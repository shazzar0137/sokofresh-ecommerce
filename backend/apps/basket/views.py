"""Basket endpoints under /api/v1/basket (Phase 5).

Guests and signed-in customers use the same endpoints: the basket is found
through the session cookie (guest) or the signed-in user. Every write needs the
CSRF header (also for guests), every response is private and never cached, and
every response is the whole basket, so the frontend replaces its copy in one go.
"""

from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from drf_spectacular.utils import OpenApiExample, OpenApiParameter, extend_schema
from rest_framework.authentication import CSRFCheck
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalogue.models import MealKit, Product
from apps.core.exceptions import problem_response
from apps.core.ratelimit import AnonAtomicThrottle, BasketWriteThrottle, UserAtomicThrottle
from apps.orders import lazy_expiry

from . import services
from .serializers import (
    AddLineSerializer,
    BasketSerializer,
    UpdateLineSerializer,
    ZoneSerializer,
    basket_data,
)
from .signals import merge_on_login

MERGE_RETRIES = 3
MERGE_RETRY_SESSION_KEY = "sokofresh_basket_merge_retries"

_UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}


def _errors(*items: tuple[int, str, list[tuple[str, str, dict]]]) -> dict:
    """x-errors extension read by apps.core.openapi (status → description + examples)."""
    result = {}
    for status, description, examples in items:
        result[str(status)] = {
            "description": description,
            "examples": {
                code: {
                    "value": {
                        "type": "about:blank",
                        "title": code.replace("_", " ").capitalize(),
                        "status": status,
                        "detail": detail,
                        "code": code,
                        "errors": [],
                        **extra,
                    }
                }
                for code, detail, extra in [(e[0], e[1], e[2]) for e in examples]
            },
        }
    return {"x-errors": result}


_CSRF = (
    403,
    "CSRF token missing or wrong (send `X-CSRFToken`).",
    [
        ("csrf_failed", "CSRF token missing or incorrect.", {}),
    ],
)
_RATE = (
    429,
    "Too many basket changes; see `Retry-After`.",
    [
        ("rate_limited", "Request was throttled. Expected available in 30 seconds.", {}),
    ],
)
_VALIDATION = (
    422,
    "Invalid request body.",
    [
        ("validation_error", "One or more fields are invalid.", {}),
    ],
)
_NOT_FOUND_LINE = (
    404,
    "The line is not in this visitor's basket.",
    [
        ("not_found", "This item is not in the basket.", {}),
    ],
)
_CONFLICTS = (
    409,
    "The basket or today's stock does not allow the change.",
    [
        ("insufficient_stock", "Only 3 can be added now.", {"max_quantity": 3}),
        ("item_unavailable", "This item is not on sale.", {}),
        ("quantity_limit", "At most 99 of one item per basket.", {"max_quantity": 99}),
        ("basket_full", "A basket can hold at most 50 different items.", {}),
    ],
)


# PATCH a line (Stage B R-5, ADV-4): above 99 is refused by validation (422),
# and a line already exists, so only stock and "no longer on sale" conflicts.
_PATCH_CONFLICTS = (
    409,
    "Today's stock does not allow raising the quantity, or the item is no longer on sale.",
    [
        ("insufficient_stock", "Only 3 can be added now.", {"max_quantity": 3}),
        ("item_unavailable", "This item is not on sale.", {}),
    ],
)


class BasketAPIView(APIView):
    """Session-aware, CSRF on every write, never cached."""

    permission_classes = [AllowAny]
    throttle_classes = [AnonAtomicThrottle, UserAtomicThrottle, BasketWriteThrottle]

    def initial(self, request, *args, **kwargs):
        if request.method in _UNSAFE and hasattr(self, request.method.lower()):
            # DRF checks CSRF only for signed-in users; guests' baskets are tied
            # to their session cookie too, so guests are checked as well. Checked
            # BEFORE the throttles, so forged cross-site posts cannot use up a
            # shared IP's basket-write allowance (adversarial ADV-7).
            check = CSRFCheck(lambda req: None)
            check.process_request(request._request)
            reason = check.process_view(request._request, None, (), {})
            if reason:
                raise PermissionDenied(f"CSRF Failed: {reason}")
        super().initial(request, *args, **kwargs)
        session = request.session
        if request.user.is_authenticated and services.GUEST_TOKEN_SESSION_KEY in session:
            # A merge that failed at sign-in is retried here, so the guest's
            # items are not hidden until the next sign-in (RR-6); at most
            # MERGE_RETRIES times per session, so a merge that always fails
            # does not run (and log) on every request (re-review L-3).
            tries = session.get(MERGE_RETRY_SESSION_KEY, 0)
            if tries < MERGE_RETRIES:
                session[MERGE_RETRY_SESSION_KEY] = tries + 1
                merge_on_login(None, request._request, request.user)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"
        session = getattr(request, "session", None)
        if (
            request.method in _UNSAFE
            and response.status_code < 400
            and session is not None
            and services.GUEST_TOKEN_SESSION_KEY in session
            and not request.user.is_authenticated
        ):
            # D-078 / Stage A BE-2: a guest basket lives 30 days since its last
            # change. Every successful write restarts the session's lifetime
            # (cookie and stored session), matching purge_guest_baskets.
            # An absolute date (re-review SA-1): a relative age would be restarted
            # by any later session save, such as a failed write or a sign-in code
            # request.
            session.set_expiry(timezone.now() + timedelta(days=settings.GUEST_BASKET_MAX_IDLE_DAYS))
        return response

    def handle_exception(self, exc):
        if isinstance(exc, services.BasketError):
            return problem_response(
                exc.status, exc.code, exc.message, extensions=exc.extensions or None
            )
        if isinstance(exc, PermissionDenied) and "CSRF" in str(exc.detail):
            return problem_response(403, "csrf_failed", "CSRF token missing or incorrect.")
        return super().handle_exception(exc)

    def basket_response(self, request, basket) -> Response:
        view = services.build_view(basket, request)
        return Response(BasketSerializer(basket_data(request, view)).data)


class BasketView(BasketAPIView):
    @extend_schema(
        operation_id="basket_retrieve",
        summary="The visitor's basket",
        description=(
            "Guest (session cookie) or signed-in customer. Never creates a basket: a "
            "visitor without one gets an empty basket. Prices, stock, delivery fee and "
            "free-delivery progress are today's."
        ),
        responses={200: BasketSerializer},
        tags=["basket"],
    )
    def get(self, request: Request) -> Response:
        return self.basket_response(request, services.find_basket(request))


class BasketLinesView(BasketAPIView):
    @extend_schema(
        operation_id="basket_lines_create",
        summary="Add a product or meal kit",
        description=(
            "Adds to the existing line for the same item. Creates the basket (and, for a "
            "guest, the session) on first use. Refused when the item is not on sale, when "
            "stock (counting every line, kits included) is short, above 99 of one item, or "
            "at 50 different items."
        ),
        request=AddLineSerializer,
        responses={200: BasketSerializer},
        examples=[
            OpenApiExample(
                "Product", value={"product": "sukuma-wiki", "quantity": 2}, request_only=True
            ),
            OpenApiExample("Meal kit", value={"meal_kit": "ugali-na-sukuma"}, request_only=True),
        ],
        extensions=_errors(_CONFLICTS, _VALIDATION, _CSRF, _RATE),
        tags=["basket"],
    )
    def post(self, request: Request) -> Response:
        data = AddLineSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        lazy_expiry.before_stock_change()  # D-098: overdue holds come back before stock is read
        values = data.validated_data
        if values.get("product"):
            item = (
                Product.objects.select_related("category", "stock_level")
                .filter(slug=values["product"])
                .first()
            )
        else:
            item = (
                MealKit.objects.prefetch_related(
                    "items__product__category", "items__product__stock_level"
                )
                .filter(slug=values["meal_kit"])
                .first()
            )
        if item is None:
            # Unknown and hidden items get the same answer (nothing is revealed).
            raise services.BasketError("item_unavailable", "This item is not on sale.")
        return self.basket_response(request, services.add_item(request, item, values["quantity"]))


_LINE_ID = OpenApiParameter("line_id", str, OpenApiParameter.PATH, description="Line `id` (UUID).")


class BasketLineView(BasketAPIView):
    @extend_schema(
        operation_id="basket_lines_partial_update",
        summary="Change a line's quantity",
        description=(
            "Lowering is always allowed (also for items no longer on sale); raising is "
            "checked against today's stock."
        ),
        parameters=[_LINE_ID],
        request=UpdateLineSerializer,
        responses={200: BasketSerializer},
        examples=[OpenApiExample("Quantity", value={"quantity": 3}, request_only=True)],
        extensions=_errors(_PATCH_CONFLICTS, _NOT_FOUND_LINE, _VALIDATION, _CSRF, _RATE),
        tags=["basket"],
    )
    def patch(self, request: Request, line_id) -> Response:
        data = UpdateLineSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        lazy_expiry.before_stock_change()  # D-098
        basket = services.set_quantity(request, line_id, data.validated_data["quantity"])
        return self.basket_response(request, basket)

    @extend_schema(
        operation_id="basket_lines_destroy",
        summary="Remove a line",
        parameters=[_LINE_ID],
        request=None,
        responses={200: BasketSerializer},
        extensions=_errors(_NOT_FOUND_LINE, _CSRF, _RATE),
        tags=["basket"],
    )
    def delete(self, request: Request, line_id) -> Response:
        return self.basket_response(request, services.remove_line(request, line_id))


class BasketZoneView(BasketAPIView):
    @extend_schema(
        operation_id="basket_zone_update",
        summary="Choose or clear the delivery area",
        description=(
            "The backend then adds the delivery fee and free-delivery progress to every "
            "basket response. Only active zones (GET /delivery-zones) are accepted."
        ),
        request=ZoneSerializer,
        responses={200: BasketSerializer},
        examples=[OpenApiExample("Zone", value={"zone": "kilimani"}, request_only=True)],
        extensions=_errors(_VALIDATION, _CSRF, _RATE),
        tags=["basket"],
    )
    def put(self, request: Request) -> Response:
        data = ZoneSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return self.basket_response(
            request, services.set_zone(request, data.validated_data["zone"])
        )


class BasketReviewView(BasketAPIView):
    @extend_schema(
        operation_id="basket_review_create",
        summary="Accept today's prices",
        description="Clears the `price_changed` warnings after the customer has seen them.",
        request=None,
        responses={200: BasketSerializer},
        extensions=_errors(_CSRF, _RATE),
        tags=["basket"],
    )
    def post(self, request: Request) -> Response:
        return self.basket_response(request, services.acknowledge_prices(request))

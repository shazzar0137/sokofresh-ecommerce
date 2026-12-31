# ruff: noqa: E501  (this file is mostly contract text: error descriptions and examples)
"""Checkout API: addresses, delivery quote and slots, placing and reading orders.

Contract v0.5.1 (shared/documentation/CONTRACTS.md; v0.4.0 agreed 2026-12-17,
v0.4.1 by the Architect, D-099, v0.5.0 by the Coordinator, D-105). Every
endpoint is built; the Phase 7 payment endpoint since B1. All endpoints need a
signed-in customer and CSRF on writes; answers carry ``Cache-Control: private,
no-store`` (addresses and pins are personal data).
"""

import uuid

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiExample,
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
)
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.exceptions import problem_response
from apps.core.openapi import x_errors
from apps.core.pagination import PageNumberPagination
from apps.core.ratelimit import AnonAtomicThrottle, CustomerActionThrottle, UserAtomicThrottle
from apps.delivery import quote as delivery_quote
from apps.delivery import services as address_services
from apps.delivery.models import MAX_ADDRESSES_PER_CUSTOMER, Address
from apps.delivery.serializers import (
    AddressSerializer,
    AddressWriteSerializer,
    DeliveryQuoteSerializer,
    DeliverySlotSerializer,
    QuoteAddressSerializer,
)
from apps.delivery.services import CheckoutError, address_data

from . import lazy_expiry, placement, reads
from .serializers import (
    OrderSerializer,
    OrderSummarySerializer,
    PaginatedOrderSummaryListSerializer,
    PlaceOrderSerializer,
    SubmitPaymentSerializer,
)

# --- Shared error entries ----------------------------------------------------------

_TOTALS = {
    "subtotal_kes": 1450,
    "kit_savings_kes": 50,
    "delivery_fee_kes": 150,
    "total_kes": 1600,
}
_AUTH = (401, "Not signed in.", [("not_authenticated", "Sign in to continue.", {})])
_CSRF = (
    403,
    "CSRF token missing or wrong (send `X-CSRFToken`).",
    [("csrf_failed", "CSRF token missing or incorrect.", {})],
)
_RATE = (
    429,
    "Too many requests; see `Retry-After`.",
    [("rate_limited", "Request was throttled. Expected available in 30 seconds.", {})],
)
_VALIDATION = (
    422,
    "Invalid request body or query.",
    [("validation_error", "One or more fields are invalid.", {})],
)
_NOT_FOUND_ADDRESS = (
    404,
    "Not one of this customer's addresses (other customers' ids also give 404).",
    [("not_found", "Not found.", {})],
)
_ADDRESS_CHECKS = (
    422,
    "Invalid body, or the pin does not fit the chosen zone (A-4): its county differs from the "
    "zone's, it is outside the counties we deliver to, or a fast zone's pin is beyond the "
    "fast-delivery radius. `pin_confirmed` must be true.",
    [
        ("validation_error", "One or more fields are invalid.", {}),
        (
            "address_outside_zone",
            "This pin is in Kiambu, not in Kilimani. Choose the area the pin is in.",
            {"pin_county": "kiambu"},
        ),
    ],
)
_ADDRESS_CONFLICTS = (
    409,
    "The zone is not active, or the customer already has 20 addresses.",
    [
        ("zone_unavailable", "We don't deliver to this area at the moment.", {}),
        ("address_limit", "You can save up to 20 addresses. Delete one first.", {}),
    ],
)
_GEO = (
    503,
    "The map check (Google Geocoding) is unavailable; try again. Nothing was saved.",
    [("geo_unavailable", "We can't check the pin right now. Please try again shortly.", {})],
)


class CheckoutDraftView(APIView):
    """Checkout endpoint: signed-in customers only. ``CheckoutError`` becomes a
    problem response; every answer is private and never stored by caches."""

    throttle_classes = [AnonAtomicThrottle, UserAtomicThrottle, CustomerActionThrottle]
    customer_action_scope = ""

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "private, no-store"  # review M5: personal data
        return response

    def handle_exception(self, exc):
        if isinstance(exc, CheckoutError):
            if exc.field_errors:
                return super().handle_exception(ValidationError(exc.field_errors))
            return problem_response(
                exc.status, exc.code, exc.message, extensions=exc.extensions or None
            )
        return super().handle_exception(exc)


# --- Addresses ------------------------------------------------------------------------


class AddressListView(CheckoutDraftView):
    customer_action_scope = "address_write"  # POST only (Google Geocoding)

    @extend_schema(
        operation_id="addresses_list",
        summary="The customer's saved addresses",
        description="Newest first, at most 20. Not paginated. Only the signed-in customer's own.",
        responses={200: AddressSerializer(many=True)},
        extensions=x_errors(_AUTH, _RATE),
        tags=["addresses"],
    )
    def get(self, request: Request) -> Response:
        addresses = Address.objects.select_related("zone").filter(customer=request.user)
        data = [address_data(a) for a in addresses[:MAX_ADDRESSES_PER_CUSTOMER]]
        return Response(AddressSerializer(data, many=True).data)

    @extend_schema(
        operation_id="addresses_create",
        summary="Save an address",
        description=(
            "Checks the confirmed pin on the server (A-4): Kenya and one of our counties, the "
            "county matches the zone's, and for a fast zone within the fast-delivery radius "
            "(straight line from the dispatch point). The address stores our zone's county."
        ),
        request=AddressWriteSerializer,
        responses={201: AddressSerializer},
        examples=[
            OpenApiExample(
                "New address",
                value={
                    "label": "Home",
                    "address_text": "Apartment 4B, Argwings Kodhek Road, Kilimani",
                    "landmark": "Opposite the petrol station",
                    "latitude": "-1.292100",
                    "longitude": "36.787600",
                    "place_id": None,
                    "zone": "kilimani",
                    "pin_confirmed": True,
                },
                request_only=True,
            )
        ],
        extensions=x_errors(_AUTH, _CSRF, _ADDRESS_CHECKS, _ADDRESS_CONFLICTS, _RATE, _GEO),
        tags=["addresses"],
    )
    def post(self, request: Request) -> Response:
        body = AddressWriteSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        address = address_services.create_address(request.user, body.validated_data)
        return Response(AddressSerializer(address_data(address)).data, status=201)


class AddressDetailView(CheckoutDraftView):
    customer_action_scope = "address_write"  # PATCH/DELETE (PATCH may call Google)

    @extend_schema(
        operation_id="addresses_partial_update",
        summary="Change a saved address",
        description=(
            "Any subset of the fields. Changing latitude, longitude or zone needs "
            "`pin_confirmed: true` and runs the pin check again. Orders already placed keep "
            "their own copy of the address."
        ),
        request=AddressWriteSerializer,
        responses={200: AddressSerializer},
        parameters=[
            OpenApiParameter(
                "address_id", OpenApiTypes.UUID, OpenApiParameter.PATH, description="Address id."
            )
        ],
        extensions=x_errors(
            _AUTH,
            _CSRF,
            _NOT_FOUND_ADDRESS,
            _ADDRESS_CHECKS,
            _ADDRESS_CONFLICTS,
            _RATE,
            _GEO,
        ),
        tags=["addresses"],
    )
    def patch(self, request: Request, address_id) -> Response:
        body = AddressWriteSerializer(data=request.data, partial=True)
        body.is_valid(raise_exception=True)
        address = address_services.update_address(request.user, address_id, body.validated_data)
        return Response(AddressSerializer(address_data(address)).data)

    @extend_schema(
        operation_id="addresses_destroy",
        summary="Delete a saved address",
        description="Orders already placed keep their own copy of the address.",
        responses={204: None},
        parameters=[
            OpenApiParameter(
                "address_id", OpenApiTypes.UUID, OpenApiParameter.PATH, description="Address id."
            )
        ],
        extensions=x_errors(_AUTH, _CSRF, _NOT_FOUND_ADDRESS, _RATE),
        tags=["addresses"],
    )
    def delete(self, request: Request, address_id) -> Response:
        address_services.delete_address(request.user, address_id)
        return Response(status=204)


# --- Delivery quote and slots ---------------------------------------------------------


class DeliveryQuoteView(CheckoutDraftView):
    customer_action_scope = "delivery_quote"  # Google Routes for fast zones

    @extend_schema(
        operation_id="delivery_quote",
        summary="Delivery mode, fee and options for an address",
        description=(
            "The zone of the address decides mode and fee (A-4). Fast zones: an arrival "
            "estimate: the zone's own estimate, raised to the Google Routes drive time when "
            "that is longer (never an error). Slot zones: the next 7 days' slots. `total_kes` "
            "is the value to send as `expected_total_kes` when placing the order. Read-only: "
            "nothing is reserved, but overdue unpaid holds are returned first (D-098). The "
            "saved pin is re-checked against its zone exactly as placement does (CD-10)."
        ),
        request=QuoteAddressSerializer,
        responses={200: DeliveryQuoteSerializer},
        examples=[
            OpenApiExample(
                "Quote",
                value={"address": "0d6c1f3e-5b8a-4c62-9f3e-2a7b1c9d4e10"},
                request_only=True,
            )
        ],
        extensions=x_errors(
            _AUTH,
            _CSRF,
            (
                400,
                "The basket is empty (CD-9).",
                [("basket_empty", "Your basket is empty.", {})],
            ),
            (
                422,
                "Invalid body, or not one of this customer's addresses (field `address`); or "
                "`address_outside_zone`: the saved pin no longer fits its zone (its county or "
                "the fast radius changed since it was saved), the same check as placement "
                "(CD-10).",
                [
                    ("validation_error", "One or more fields are invalid.", {}),
                    (
                        "address_outside_zone",
                        "This address no longer fits Kilimani. Edit the pin or choose another "
                        "area.",
                        {"pin_county": "nairobi"},
                    ),
                ],
            ),
            (
                409,
                "The address's zone is not active now.",
                [("zone_unavailable", "We don't deliver to this area at the moment.", {})],
            ),
            _RATE,
        ),
        tags=["delivery"],
    )
    def post(self, request: Request) -> Response:
        body = QuoteAddressSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        lazy_expiry.before_stock_change()  # D-098: stock flags and slot places are current
        data = delivery_quote.quote(request.user, body.validated_data["address"])
        return Response(DeliveryQuoteSerializer(data).data)


class DeliverySlotListView(CheckoutDraftView):
    @extend_schema(
        operation_id="delivery_slots_list",
        summary="Delivery slots of a zone",
        description=(
            "The next 7 days' slots of an active slot zone, in time order (Africa/Nairobi). "
            "Each shows only whether it can be booked (`is_available`), never how many places "
            "remain. Capacity is checked again when the order is placed. A fast zone has no "
            "slots (empty list). Not paginated."
        ),
        parameters=[
            OpenApiParameter(
                "zone", str, OpenApiParameter.QUERY, required=True, description="Zone slug."
            )
        ],
        responses={200: DeliverySlotSerializer(many=True)},
        extensions=x_errors(
            _AUTH,
            (
                422,
                "`zone` missing or not an active zone.",
                [("validation_error", "One or more fields are invalid.", {})],
            ),
            _RATE,
        ),
        tags=["delivery"],
    )
    def get(self, request: Request) -> Response:
        zone = delivery_quote.zone_for_slots(request.query_params.get("zone"))
        return Response(DeliverySlotSerializer(delivery_quote.slots_for(zone), many=True).data)


# --- Orders ---------------------------------------------------------------------------

_PLACE_400 = (
    400,
    "The basket has nothing to order, or the `Idempotency-Key` header is missing or not a UUID.",
    [
        ("basket_empty", "Your basket is empty.", {}),
        ("idempotency_key_invalid", "Send an Idempotency-Key header with a new UUID.", {}),
    ],
)
_PLACE_409 = (
    409,
    "The order cannot be placed as sent. Nothing was reserved and the basket is unchanged. "
    "Only one problem is reported, in this order: too_many_open_orders, zone_unavailable, "
    "payment_timing_unavailable, out_of_stock, slot_unavailable, slot_full, price_changed. "
    "Every 409 carries `totals` "
    "recalculated now; `out_of_stock` also lists `lines`. After the customer accepts new "
    "totals or changes anything, send a **new** Idempotency-Key.",
    [
        (
            "too_many_open_orders",
            "You already have 5 open orders. Wait for one to be delivered or cancelled, then "
            "try again.",
            {"limit": 5, "open_orders": 5, "totals": _TOTALS},
        ),
        (
            "zone_unavailable",
            "We don't deliver to this area at the moment.",
            {"totals": {**_TOTALS, "delivery_fee_kes": None, "total_kes": None}},
        ),
        (
            "payment_timing_unavailable",
            "Paying now is not available at the moment.",
            {"totals": _TOTALS},
        ),
        (
            "out_of_stock",
            "Some items are no longer available in the quantity in your basket.",
            {
                "totals": _TOTALS,
                "lines": [
                    {
                        "line_id": "5b0c2b8e-1d3a-4f2e-9c1a-7e6d5c4b3a21",
                        "kind": "product",
                        "slug": "sukuma-wiki",
                        "name_en": "Sukuma wiki (bunch)",
                        "name_sw": "Sukuma wiki (fungu)",
                        "requested_quantity": 4,
                        "available_quantity": 3,
                    }
                ],
            },
        ),
        ("slot_full", "This delivery slot is full. Choose another slot.", {"totals": _TOTALS}),
        (
            "slot_unavailable",
            "This delivery slot can no longer be booked. Choose another slot.",
            {"totals": _TOTALS},
        ),
        (
            "price_changed",
            "Prices or the delivery fee changed. Check the new total.",
            {"totals": {**_TOTALS, "total_kes": 1650, "subtotal_kes": 1500}},
        ),
    ],
)
_PLACE_422 = (
    422,
    "Invalid body (including: address not the customer's, slot missing for a slot zone, slot "
    "given for a fast zone, slot of another zone); the saved pin no longer fits its zone; or "
    "the Idempotency-Key was already used by this customer for a different request.",
    [
        ("validation_error", "One or more fields are invalid.", {}),
        (
            "address_outside_zone",
            "This address is no longer inside its delivery area. Update the pin.",
            {"pin_county": "nairobi"},
        ),
        (
            "idempotency_key_reused",
            "This Idempotency-Key was used for a different order request.",
            {},
        ),
    ],
)


class OrderListView(CheckoutDraftView):
    customer_action_scope = "order_place"  # POST only: each order holds stock (SEC-101)

    @extend_schema(
        operation_id="orders_list",
        summary="The customer's orders",
        description="Newest first, paginated (`?page=`, `page_size` 1–100). Only the customer's own.",
        parameters=[
            OpenApiParameter(
                "page", int, OpenApiParameter.QUERY, description="Page number, from 1."
            ),
            OpenApiParameter(
                "page_size", int, OpenApiParameter.QUERY, description="1–100, default 24."
            ),
        ],
        responses={200: PaginatedOrderSummaryListSerializer},
        extensions=x_errors(
            _AUTH,
            _VALIDATION,
            (404, "A page past the last one.", [("not_found", "Not found.", {})]),
            _RATE,
        ),
        tags=["orders"],
    )
    def get(self, request: Request) -> Response:
        paginator = PageNumberPagination()
        page = paginator.paginate_queryset(reads.summaries_for(request.user), request, view=self)
        return paginator.get_paginated_response(
            OrderSummarySerializer([reads.summary_data(o) for o in page], many=True).data
        )

    @extend_schema(
        operation_id="orders_create",
        summary="Place an order from the basket",
        description=(
            "Recalculates everything on the server (prices, counted stock, kit parts, fee, slot) "
            "and reserves the stock in one transaction. A line is never shrunk: if any quantity "
            "cannot be supplied, the whole order is refused (409 `out_of_stock`). The basket is "
            "emptied only when the order is placed.\n\n"
            "**Idempotency-Key** (required header, UUID, unique per customer):\n"
            "- first success: **201** with the order;\n"
            "- same key and the same request (same `address`, `payment_timing`, `slot`, "
            "`expected_total_kes`): **200** with the original order, nothing reserved again, "
            "even if the basket changed since;\n"
            "- same key, different request: **422** `idempotency_key_reused`;\n"
            "- a refused request (any 4xx) records nothing, so the same key may be sent again; "
            "only a key that already placed an order gives 422 for a different request.\n"
            "Client rule: make a new key each time the customer presses Place order, and reuse "
            "it only while the outcome is unknown (timeout, network error): for automatic "
            "retries, and for the next press of the unchanged request. Accepting new "
            "totals or changing anything else is a new press, so a new key.\n\n"
            "**Checks, in this order** (the first that fails answers): sign-in 401 → CSRF 403 → "
            "rate 429 → header 400 `idempotency_key_invalid` → body 422 `validation_error` → "
            "(customer's basket locked) existing key: 200 replay or 422 `idempotency_key_reused` "
            "→ 400 `basket_empty` → 422 `validation_error` for address / slot fields → 422 "
            "`address_outside_zone` → 409 `too_many_open_orders` → `zone_unavailable` → "
            "`payment_timing_unavailable` → `out_of_stock` → `slot_unavailable` → `slot_full` → "
            "`price_changed`. So a retry after "
            "success gets the 200 replay even though the basket is now empty.\n\n"
            "Pay now: the order is `awaiting_payment` and holds its stock until `reserved_until` "
            "(store setting `payment_hold_minutes`, default 30). Pay on delivery: `confirmed`, "
            "held until delivered or cancelled. Payment itself is Phase 7. A customer may have at "
            "most `max_open_orders` open orders (store setting, default 5; D-098)."
        ),
        parameters=[
            OpenApiParameter(
                "Idempotency-Key",
                OpenApiTypes.UUID,
                OpenApiParameter.HEADER,
                required=True,
                description="A new UUID for each new order request; the same one only for an identical retry.",
            )
        ],
        request=PlaceOrderSerializer,
        responses={
            201: OpenApiResponse(
                OrderSerializer, description="Placed: stock reserved, basket emptied."
            ),
            200: OpenApiResponse(
                OrderSerializer,
                description="Identical retry (same key, same request): the original order; nothing reserved again.",
            ),
        },
        examples=[
            OpenApiExample(
                "Slot zone, pay now",
                value={
                    "address": "0d6c1f3e-5b8a-4c62-9f3e-2a7b1c9d4e10",
                    "payment_timing": "pay_now",
                    "slot": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
                    "expected_total_kes": 1600,
                },
                request_only=True,
            ),
            OpenApiExample(
                "Fast zone, pay on delivery",
                value={
                    "address": "0d6c1f3e-5b8a-4c62-9f3e-2a7b1c9d4e10",
                    "payment_timing": "pay_on_delivery",
                    "slot": None,
                    "expected_total_kes": 1600,
                },
                request_only=True,
            ),
        ],
        extensions=x_errors(_PLACE_400, _AUTH, _CSRF, _PLACE_409, _PLACE_422, _RATE),
        tags=["orders"],
    )
    def post(self, request: Request) -> Response:
        # Header before body (contract check order): 400 then 422.
        try:
            key = uuid.UUID(request.headers.get("Idempotency-Key", "").strip())
        except ValueError:
            return problem_response(
                400,
                "idempotency_key_invalid",
                "Send an Idempotency-Key header with a new UUID for each order request.",
            )
        body = PlaceOrderSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        placed = placement.place_order(request.user, key, body.validated_data)
        order = reads.orders_for(request.user).get(pk=placed.order.pk)
        return Response(
            OrderSerializer(reads.order_data(order)).data,
            status=201 if placed.created else 200,
        )


class OrderDetailView(CheckoutDraftView):
    @extend_schema(
        operation_id="orders_retrieve",
        summary="One order with its status history",
        description=(
            "Only the customer's own orders; any other reference gives 404 (A-7). The "
            "reference is read case-insensitively and surrounding spaces are ignored "
            "(`sf-7k3m9qx2 ` finds `SF-7K3M9QX2`)."
        ),
        parameters=[
            OpenApiParameter(
                "reference", str, OpenApiParameter.PATH, description="e.g. SF-7K3M9QX2."
            )
        ],
        responses={200: OrderSerializer},
        extensions=x_errors(
            _AUTH,
            (404, "Not one of this customer's orders.", [("not_found", "Not found.", {})]),
            _RATE,
        ),
        tags=["orders"],
    )
    def get(self, request: Request, reference: str) -> Response:
        order = reads.customer_order(request.user, reference)
        return Response(OrderSerializer(reads.order_data(order)).data)


# --- Payments (Phase 7 B1, contract v0.5.1) ------------------------------------------

_PAY_400 = (
    400,
    "The `Idempotency-Key` header is missing or not a UUID.",
    [("idempotency_key_invalid", "Send an Idempotency-Key header with a new UUID.", {})],
)
_PAY_404 = (
    404,
    "Not one of this customer's orders (other customers' references also give 404).",
    [("not_found", "Not found.", {})],
)
_PAY_422 = (
    422,
    "The code is not 10 letters and digits after spaces are removed (field `mpesa_code`), "
    "or the Idempotency-Key was already used by this customer for a different request.",
    [
        ("validation_error", "One or more fields are invalid.", {}),
        (
            "idempotency_key_reused",
            "This Idempotency-Key was used for a different payment code.",
            {},
        ),
    ],
)
_PAY_409 = (
    409,
    "The code cannot be accepted (one code per request, in this order of precedence): "
    "`payment_not_expected` (a pay-on-delivery order takes no code here), "
    "`order_already_paid` (a code on this order was already found: `paid`, `refund_due` or "
    "`refunded`), `payment_pending` (a code for this order is still `awaiting_verification`; on "
    "an `expired` or `cancelled` order only a `late` code still being checked counts), "
    "`payment_attempts_exhausted` (on an `expired` or `cancelled` order: 3 late codes were "
    "already sent), `mpesa_code_used` (the code is already on a payment; it never says whose "
    "order). On an `expired` or `cancelled` order `payment_pending` and "
    "`payment_attempts_exhausted` count late codes only; otherwise the code is recorded as "
    "`late` (201). **Every 409 refusal is listed for staff** (customer, order, code, reason), "
    "once per customer, order and code, so money that was really sent is found and refunded.",
    [
        (
            "payment_not_expected",
            "This order is paid on delivery, so no M-Pesa code is needed here.",
            {},
        ),
        ("order_already_paid", "We have already found a payment for this order.", {}),
        (
            "payment_pending",
            "We're already checking a code for this order. We'll let you know soon.",
            {},
        ),
        (
            "payment_attempts_exhausted",
            "We have already received 3 codes for this order. Our staff will contact you.",
            {},
        ),
        (
            "mpesa_code_used",
            "This M-Pesa code has already been used. Check the code in your M-Pesa message.",
            {},
        ),
    ],
)
# The customer-facing text of each 409 (never says whose order used a code).
PAYMENT_REFUSALS = {code: detail for code, detail, _ext in _PAY_409[2]}


class OrderPaymentView(CheckoutDraftView):
    customer_action_scope = "payment_submit"

    @extend_schema(
        operation_id="orders_payments_create",
        summary="Send the M-Pesa code for a pay-now order",
        description=(
            "**Contract v0.5.1 (built in Phase 7 B1).** The customer pays "
            "the order's `payment_instructions` with Pochi la Biashara and sends the "
            "confirmation code (also allowed on an `expired` or `cancelled` pay-now order: "
            '"Already paid? Send your code"). The payer\'s number is never sent: staff read '
            "it from the statement. Staff check every code against the business M-Pesa "
            "statement (ADR-0012); the API never marks a payment paid by itself.\n\n"
            "**Outcomes (plan §3.3; full table in CONTRACTS.md):**\n"
            "- `awaiting_payment`, hold not overdue, codes left: **201**, the order becomes "
            "`awaiting_verification` and the code `awaiting_verification`. The hold no longer "
            "expires while staff check (no automatic end, P7-4).\n"
            "- An overdue hold is expired first (as other writes do, D-098), so the code is "
            "then late.\n"
            "- The order is `expired` or `cancelled`: the code is still recorded (**201**, "
            "payment `late`, D-093). It never revives the order; staff mark it `refund_due` if "
            "they find the money, else `rejected`. One late code at a time is checked "
            "(`payment_pending`) and at most 3 late codes per order "
            "(`payment_attempts_exhausted`).\n"
            "- Staff later mark a code `paid` (order `confirmed`) or `rejected` (order back to "
            "`awaiting_payment` with a new `payment_hold_minutes`; rejecting the **third** code "
            "cancels the order and returns its stock, P7-3).\n"
            "- Refunds are sent by the owner by phone; the system never moves money and the "
            "API never shows a refund amount or number. Before a refund the owner confirms the "
            "payer's number with the customer and checks its M-Pesa name matches the payment "
            "(owner decision D-107).\n"
            "- Staff may reopen a code rejected too early, and the superuser may move a code "
            "typed on the wrong order: neither ever revives an `expired` or `cancelled` order "
            "(rows in CONTRACTS.md).\n\n"
            "**Idempotency-Key** (required header, UUID, unique per customer among payment "
            "codes; a separate set from `POST /orders` keys): same key, same order and same "
            "code → **200** with that order as it is now; same key with a different order or "
            "a different code, after that key recorded a payment → 422 "
            "`idempotency_key_reused`. A refused request creates no payment and changes no "
            "order; a 409 refusal is listed for staff (customer, order, code, reason), once per "
            "customer, order and code, so money that was really sent is found and refunded. "
            'It never tells the customer whose order used a code. "Same code" = the code '
            "after all whitespace is removed and the letters a–z made capital.\n\n"
            "**All checks, in order:** 401 → 403 CSRF → 429 (10 codes per hour per customer) "
            "→ 400 `idempotency_key_invalid` → 422 body → 404 order not the customer's → "
            "(order row locked; an overdue hold expired first) existing key: 200 replay / 422 "
            "`idempotency_key_reused` → the 409s below."
        ),
        parameters=[
            OpenApiParameter(
                "reference", str, OpenApiParameter.PATH, description="e.g. SF-7K3M9QX2."
            ),
            OpenApiParameter(
                "Idempotency-Key",
                OpenApiTypes.UUID,
                OpenApiParameter.HEADER,
                required=True,
                description="A new UUID each time the customer presses Send; the same one only for an identical retry.",
            ),
        ],
        request=SubmitPaymentSerializer,
        examples=[
            OpenApiExample(
                "A made-up code",
                value={"mpesa_code": "TEST1234AB"},
                request_only=True,
            )
        ],
        responses={
            201: OpenApiResponse(
                OrderSerializer,
                description="Code recorded: the order as it is now (normally "
                "`awaiting_verification`; `expired` or `cancelled` with a `late` payment).",
            ),
            200: OpenApiResponse(
                OrderSerializer, description="Identical retry: the order as it is now."
            ),
        },
        extensions=x_errors(_PAY_400, _AUTH, _CSRF, _PAY_404, _PAY_409, _PAY_422, _RATE),
        tags=["orders"],
    )
    def post(self, request: Request, reference: str) -> Response:
        from apps.payments import services as payments

        # Contract check order: header (400) → body (422) → order (404) → the rest.
        try:
            key = uuid.UUID(request.headers.get("Idempotency-Key", "").strip())
        except ValueError:
            return problem_response(
                400,
                "idempotency_key_invalid",
                "Send an Idempotency-Key header with a new UUID each time you press Send.",
            )
        body = SubmitPaymentSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        code = payments.clean_code(body.validated_data["mpesa_code"])
        if not payments.code_is_valid(code):
            raise ValidationError(
                {"mpesa_code": ["Type the 10 letters and digits from your M-Pesa message."]}
            )
        order = reads.customer_order(request.user, reference)
        result = payments.submit_code(
            order=order, customer=request.user, idempotency_key=key, code=code
        )
        if result.problem == "idempotency_key_reused":
            return problem_response(
                422,
                "idempotency_key_reused",
                "This Idempotency-Key was used for a different payment code.",
            )
        if result.problem:
            return problem_response(409, result.problem, PAYMENT_REFUSALS[result.problem])
        current = reads.orders_for(request.user).get(pk=result.order.pk)
        return Response(
            OrderSerializer(reads.order_data(current)).data,
            status=201 if result.created else 200,
        )

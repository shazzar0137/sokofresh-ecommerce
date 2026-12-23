"""Public catalogue endpoints under /api/v1/ (read-only, Phase 4)."""

from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import generics
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.public_api import PublicReadMixin
from apps.orders import lazy_expiry
from apps.store.models import StoreSettings

from . import selectors
from .serializers import (
    CategorySerializer,
    MealKitSerializer,
    ProductDetailSerializer,
    ProductQuerySerializer,
    ProductSummarySerializer,
)

_SLUG_PATH = OpenApiParameter("slug", str, OpenApiParameter.PATH, description="URL slug.")


class StoreThresholdContextMixin:
    # Not a docstring: drf-spectacular would publish it as the endpoint description.
    # Loads the store's low-stock default once per request for the serializers.

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["store_low_stock_threshold"] = StoreSettings.current().low_stock_threshold
        return context


class CategoryListView(PublicReadMixin, generics.ListAPIView):
    serializer_class = CategorySerializer
    pagination_class = None

    @extend_schema(
        operation_id="categories_list",
        summary="Category tabs",
        description="Active categories in display order. Not paginated (a short list).",
        tags=["catalogue"],
    )
    def get(self, request: Request, *args, **kwargs) -> Response:
        return super().get(request, *args, **kwargs)

    def get_queryset(self):
        return selectors.active_categories()


class ProductListView(PublicReadMixin, StoreThresholdContextMixin, generics.ListAPIView):
    serializer_class = ProductSummarySerializer

    @extend_schema(
        operation_id="products_list",
        summary="Products (shop, category tabs and search)",
        description=(
            "Active products in active categories. Out-of-stock products are included "
            "with `stock.status = out_of_stock`. Paginated."
        ),
        parameters=[ProductQuerySerializer],
        tags=["catalogue"],
    )
    def get(self, request: Request, *args, **kwargs) -> Response:
        lazy_expiry.before_catalogue_read()  # D-098: overdue holds come back (throttled)
        return super().get(request, *args, **kwargs)

    def list(self, request: Request, *args, **kwargs) -> Response:
        if request.query_params.get("q", "").strip():
            with selectors.search_settings():
                return super().list(request, *args, **kwargs)
        return super().list(request, *args, **kwargs)

    def get_queryset(self):
        params = ProductQuerySerializer(data=self.request.query_params)
        params.is_valid(raise_exception=True)
        data = params.validated_data
        return selectors.product_list(
            category=data.get("category") or None,
            q=data.get("q") or None,
            ordering=data.get("ordering") or "featured",
        )


class ProductDetailView(PublicReadMixin, StoreThresholdContextMixin, generics.RetrieveAPIView):
    serializer_class = ProductDetailSerializer
    lookup_field = "slug"

    @extend_schema(
        operation_id="products_retrieve",
        summary="Product detail",
        description="An active product in an active category, with its images and farm or "
        "supplier profile. Hidden or unknown slugs give 404.",
        parameters=[_SLUG_PATH],
        tags=["catalogue"],
    )
    def get(self, request: Request, *args, **kwargs) -> Response:
        lazy_expiry.before_catalogue_read()  # D-098: overdue holds come back (throttled)
        return super().get(request, *args, **kwargs)

    def get_queryset(self):
        return selectors.product_detail()


class MealKitListView(PublicReadMixin, generics.ListAPIView):
    serializer_class = MealKitSerializer

    @extend_schema(
        operation_id="meal_kits_list",
        summary="Meal kits",
        description="Active kits with their items, kit price, separate total and availability.",
        tags=["catalogue"],
    )
    def get(self, request: Request, *args, **kwargs) -> Response:
        lazy_expiry.before_catalogue_read()  # D-098: overdue holds come back (throttled)
        return super().get(request, *args, **kwargs)

    def get_queryset(self):
        return selectors.meal_kits()


class MealKitDetailView(PublicReadMixin, generics.RetrieveAPIView):
    serializer_class = MealKitSerializer
    lookup_field = "slug"

    @extend_schema(
        operation_id="meal_kits_retrieve",
        summary="Meal kit detail",
        description="An active kit. Kits containing a hidden product are hidden (404).",
        parameters=[_SLUG_PATH],
        tags=["catalogue"],
    )
    def get(self, request: Request, *args, **kwargs) -> Response:
        lazy_expiry.before_catalogue_read()  # D-098: overdue holds come back (throttled)
        return super().get(request, *args, **kwargs)

    def get_queryset(self):
        return selectors.meal_kits()

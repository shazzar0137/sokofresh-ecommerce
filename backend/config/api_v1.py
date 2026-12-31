"""Routes for /api/v1/. Each app adds its own routes here as it is built."""

from django.conf import settings
from django.urls import path

from apps.basket.views import (
    BasketLinesView,
    BasketLineView,
    BasketReviewView,
    BasketView,
    BasketZoneView,
)
from apps.catalogue.views import (
    CategoryListView,
    MealKitDetailView,
    MealKitListView,
    ProductDetailView,
    ProductListView,
)
from apps.core.views import HealthView
from apps.delivery.views import DeliveryZoneListView
from apps.orders.views import (
    AddressDetailView,
    AddressListView,
    DeliveryQuoteView,
    DeliverySlotListView,
    OrderDetailView,
    OrderListView,
    OrderPaymentView,
)
from apps.store.views import StoreSettingsView

app_name = "api_v1"

urlpatterns = [
    path("health", HealthView.as_view(), name="health"),
    # Public catalogue and store (Phase 4)
    path("categories", CategoryListView.as_view(), name="category-list"),
    path("products", ProductListView.as_view(), name="product-list"),
    path("products/<slug:slug>", ProductDetailView.as_view(), name="product-detail"),
    path("meal-kits", MealKitListView.as_view(), name="meal-kit-list"),
    path("meal-kits/<slug:slug>", MealKitDetailView.as_view(), name="meal-kit-detail"),
    path("store-settings", StoreSettingsView.as_view(), name="store-settings"),
    path("delivery-zones", DeliveryZoneListView.as_view(), name="delivery-zone-list"),
    # Server basket for guests and customers (Phase 5)
    path("basket", BasketView.as_view(), name="basket"),
    path("basket/lines", BasketLinesView.as_view(), name="basket-lines"),
    path("basket/lines/<uuid:line_id>", BasketLineView.as_view(), name="basket-line"),
    path("basket/zone", BasketZoneView.as_view(), name="basket-zone"),
    path("basket/review", BasketReviewView.as_view(), name="basket-review"),
    # Checkout and orders (Phase 6, contract v0.4.1)
    path("addresses", AddressListView.as_view(), name="address-list"),
    path("addresses/<uuid:address_id>", AddressDetailView.as_view(), name="address-detail"),
    path("delivery/quote", DeliveryQuoteView.as_view(), name="delivery-quote"),
    path("delivery/slots", DeliverySlotListView.as_view(), name="delivery-slots"),
    path("orders", OrderListView.as_view(), name="order-list"),
    path("orders/<str:reference>", OrderDetailView.as_view(), name="order-detail"),
    # Payments (Phase 7, contract v0.5.0; 501 until B1)
    path("orders/<str:reference>/payments", OrderPaymentView.as_view(), name="order-payments"),
]

if settings.API_DOCS_ENABLED:
    from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerSplitView

    urlpatterns += [
        path("schema", SpectacularAPIView.as_view(), name="schema"),
        path("docs/", SpectacularSwaggerSplitView.as_view(url_name="api_v1:schema"), name="docs"),
    ]

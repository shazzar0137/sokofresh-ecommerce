"""GET /api/v1/delivery-zones (public)."""

from drf_spectacular.utils import extend_schema
from rest_framework import generics
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.public_api import PublicReadMixin
from apps.store.models import StoreSettings

from .models import DeliveryZone
from .serializers import DeliveryZoneSerializer


class DeliveryZoneListView(PublicReadMixin, generics.ListAPIView):
    serializer_class = DeliveryZoneSerializer
    pagination_class = None

    @extend_schema(
        operation_id="delivery_zones_list",
        summary="Delivery zones",
        description="Active zones for the zone picker, in display order. Not paginated.",
        tags=["delivery"],
    )
    def get(self, request: Request, *args, **kwargs) -> Response:
        return super().get(request, *args, **kwargs)

    def get_queryset(self):
        return DeliveryZone.objects.filter(is_active=True).order_by("sort_order", "name", "id")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["store_free_delivery_threshold_kes"] = StoreSettings.objects.values_list(
            "free_delivery_threshold_kes", flat=True
        ).first()
        return context

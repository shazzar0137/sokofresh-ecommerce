"""GET /api/v1/store-settings (public)."""

from drf_spectacular.utils import extend_schema
from rest_framework.generics import GenericAPIView
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.public_api import PublicReadMixin

from .models import StoreSettings
from .serializers import StoreSettingsSerializer


class StoreSettingsView(PublicReadMixin, GenericAPIView):
    serializer_class = StoreSettingsSerializer

    @extend_schema(
        operation_id="store_settings_retrieve",
        summary="Store settings",
        description="Store information, homepage messages, free-delivery threshold and "
        "which payment timings are offered.",
        tags=["store"],
    )
    def get(self, request: Request) -> Response:
        return Response(self.get_serializer(StoreSettings.current()).data)

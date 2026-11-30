"""Public delivery-zone list for the zone picker (no maps in Phase 4)."""

from rest_framework import serializers

from apps.core.serializers import PublicModelSerializer

from .models import DeliveryZone


class DeliveryZoneSerializer(PublicModelSerializer):
    coverage_description = serializers.SerializerMethodField()
    free_delivery_threshold_kes = serializers.SerializerMethodField(
        help_text="The zone's own threshold, else the store default; null = no free delivery."
    )

    class Meta:
        model = DeliveryZone
        fields = (
            "slug",
            "name",
            "county",
            "coverage_description",
            "mode",
            "fee_kes",
            "free_delivery_threshold_kes",
            "eta_min_minutes",
            "eta_max_minutes",
            "is_demo",
        )
        public_help_texts = {
            "fee_kes": "Delivery fee, whole Kenyan shillings.",
            "eta_min_minutes": "Fast zones: shortest estimate in minutes; null for slot zones.",
            "eta_max_minutes": "Fast zones: longest estimate in minutes; null for slot zones.",
            "is_demo": "Sample data from the demo seed command (not real fees).",
        }

    def get_coverage_description(self, obj: DeliveryZone) -> str | None:
        return obj.coverage_description or None

    def get_free_delivery_threshold_kes(self, obj: DeliveryZone) -> int | None:
        return obj.effective_free_delivery_threshold(
            self.context.get("store_free_delivery_threshold_kes")
        )

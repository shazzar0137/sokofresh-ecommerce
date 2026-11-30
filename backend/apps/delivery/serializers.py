"""Public delivery-zone list for the zone picker (no maps in Phase 4)."""

from rest_framework import serializers

from .models import DeliveryZone


class DeliveryZoneSerializer(serializers.ModelSerializer):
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

    def get_coverage_description(self, obj: DeliveryZone) -> str | None:
        return obj.coverage_description or None

    def get_free_delivery_threshold_kes(self, obj: DeliveryZone) -> int | None:
        if obj.free_delivery_threshold_kes is not None:
            return obj.free_delivery_threshold_kes
        return self.context.get("store_free_delivery_threshold_kes")

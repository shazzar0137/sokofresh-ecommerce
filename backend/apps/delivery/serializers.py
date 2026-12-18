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


# --- Phase 6 (contract v0.4.0): addresses, slots and the delivery quote ------------
# Draft shapes. Endpoints answer 501 `not_implemented` until they are built
# (docs/PHASE_6_PLAN.md §6); the frontend builds against these schemas and mocks.

COUNTY_CHOICES = DeliveryZone.County.choices


class ZoneRefSerializer(serializers.Serializer):
    slug = serializers.CharField()
    name = serializers.CharField()
    county = serializers.ChoiceField(choices=COUNTY_CHOICES)
    mode = serializers.ChoiceField(
        choices=DeliveryZone.Mode.choices,
        help_text="Set by the zone (D-062, A-4): fast = same day with an arrival estimate; "
        "slots = the customer picks a delivery slot.",
    )


class AddressSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    label = serializers.CharField(
        max_length=40, allow_blank=True, help_text='The customer\'s name for it, e.g. "Home".'
    )
    address_text = serializers.CharField(
        max_length=240, help_text="Building, street and area, as the customer typed it."
    )
    landmark = serializers.CharField(
        max_length=240, allow_blank=True, help_text="Landmark or directions for the rider."
    )
    latitude = serializers.DecimalField(max_digits=9, decimal_places=6)
    longitude = serializers.DecimalField(max_digits=9, decimal_places=6)
    place_id = serializers.CharField(
        max_length=300, allow_null=True, help_text="Google place ID, when the pin came from search."
    )
    zone = ZoneRefSerializer()
    county = serializers.ChoiceField(
        choices=COUNTY_CHOICES,
        help_text="Our zone's county, stored after the pin check passed (never Google's answer).",
    )
    created_at = serializers.DateTimeField()
    updated_at = serializers.DateTimeField()


class AddressWriteSerializer(serializers.Serializer):
    """POST (all required except label, landmark, place_id) and PATCH (any subset).
    Changing latitude, longitude or zone needs ``pin_confirmed: true`` and is checked again."""

    label = serializers.CharField(max_length=40, allow_blank=True, required=False, default="")
    address_text = serializers.CharField(max_length=240)
    landmark = serializers.CharField(max_length=240, allow_blank=True, required=False, default="")
    latitude = serializers.DecimalField(max_digits=9, decimal_places=6, min_value=-90, max_value=90)
    longitude = serializers.DecimalField(
        max_digits=9, decimal_places=6, min_value=-180, max_value=180
    )
    place_id = serializers.CharField(max_length=300, allow_null=True, required=False, default=None)
    zone = serializers.SlugField(max_length=80, help_text="Slug of an active delivery zone.")
    pin_confirmed = serializers.BooleanField(
        help_text="Must be true: the customer saw the pin on the map and confirmed it (A-4)."
    )


class DeliverySlotSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    date = serializers.DateField(help_text="Delivery date (Africa/Nairobi).")
    starts_at = serializers.DateTimeField(help_text="With the +03:00 offset.")
    ends_at = serializers.DateTimeField()
    cutoff_at = serializers.DateTimeField(help_text="Orders for this slot close at this time.")
    is_available = serializers.BooleanField(
        help_text="False when full or past its cut-off. "
        "The remaining number of places is never shown."
    )


class QuoteAddressSerializer(serializers.Serializer):
    """Body of POST /delivery/quote (component name: QuoteAddressRequest)."""

    address = serializers.UUIDField(help_text="One of the customer's saved addresses.")


class DeliveryQuoteSerializer(serializers.Serializer):
    zone = ZoneRefSerializer()
    mode = serializers.ChoiceField(choices=DeliveryZone.Mode.choices)
    basket_subtotal_kes = serializers.IntegerField(
        min_value=0,
        help_text="Current prices × the quantities in the basket (the same rule as placing "
        "the order, so total_kes can be sent as expected_total_kes).",
    )
    has_stock_problems = serializers.BooleanField(
        help_text="True when any basket line cannot be supplied in full now (sold out, not on "
        "sale, or limited stock): placing the order would give 409 out_of_stock, so send the "
        "customer back to the basket first.",
    )
    base_fee_kes = serializers.IntegerField(min_value=0, help_text="The zone's delivery fee.")
    free_delivery_threshold_kes = serializers.IntegerField(
        min_value=1,
        allow_null=True,
        help_text="Zone threshold, else the store default; null = none.",
    )
    delivery_fee_kes = serializers.IntegerField(
        min_value=0,
        help_text="0 when the subtotal reaches the free-delivery threshold, else base_fee_kes.",
    )
    total_kes = serializers.IntegerField(
        min_value=0,
        help_text="basket_subtotal_kes + delivery_fee_kes: "
        "the value to send as expected_total_kes.",
    )
    eta_min_minutes = serializers.IntegerField(
        min_value=1, allow_null=True, help_text="Fast zones: arrival estimate; null for slot zones."
    )
    eta_max_minutes = serializers.IntegerField(min_value=1, allow_null=True)
    slots = DeliverySlotSerializer(
        many=True, help_text="Slot zones: the next 7 days' slots; empty for fast zones."
    )

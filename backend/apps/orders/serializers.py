"""Orders API shapes (Phase 6, contract v0.4.0 draft; docs/PHASE_6_PLAN.md §5.3–5.5, §6).

Endpoints answer 501 `not_implemented` until they are built. Money is whole
Kenyan shillings (integers) everywhere.
"""

from rest_framework import serializers

from apps.delivery.models import DeliveryZone
from apps.delivery.serializers import ZoneRefSerializer

ORDER_STATUSES = (
    ("awaiting_payment", "Waiting for payment (pay now)"),
    ("confirmed", "Confirmed (pay on delivery)"),
    ("preparing", "Being prepared"),
    ("out_for_delivery", "Out for delivery"),
    ("delivered", "Delivered"),
    ("cancelled", "Cancelled"),
    ("expired", "Expired (not paid in time)"),
)
PAYMENT_TIMINGS = (
    ("pay_now", "Pay now"),
    ("pay_on_delivery", "Pay on delivery"),
)


class PlaceOrderSerializer(serializers.Serializer):
    address = serializers.UUIDField(help_text="One of the customer's saved addresses.")
    payment_timing = serializers.ChoiceField(
        choices=PAYMENT_TIMINGS, help_text="Must be allowed by store settings now."
    )
    slot = serializers.UUIDField(
        allow_null=True,
        required=False,
        default=None,
        help_text="Required for a slot zone (a slot of that zone); must be null for a fast zone.",
    )
    expected_total_kes = serializers.IntegerField(
        min_value=0,
        help_text="The total the customer saw (DeliveryQuote.total_kes). Any difference from "
        "the server's recalculation is 409 `price_changed` (A-6).",
    )


class OrderTotalsSerializer(serializers.Serializer):
    """A placed order's totals (never null)."""

    subtotal_kes = serializers.IntegerField(min_value=0, help_text="Sum of the line totals.")
    kit_savings_kes = serializers.IntegerField(
        min_value=0, help_text="Information only: already inside the kit prices."
    )
    delivery_fee_kes = serializers.IntegerField(
        min_value=0, help_text="After the free-delivery threshold."
    )
    total_kes = serializers.IntegerField(min_value=0, help_text="subtotal_kes + delivery_fee_kes.")


class OrderLinePartSerializer(serializers.Serializer):
    slug = serializers.CharField()
    name_en = serializers.CharField()
    name_sw = serializers.CharField(allow_null=True)
    quantity = serializers.IntegerField(min_value=1, help_text="Units per one kit.")


class OrderLineSerializer(serializers.Serializer):
    """A snapshot taken when the order was placed: later catalogue changes never alter it."""

    kind = serializers.ChoiceField(choices=(("product", "Product"), ("meal_kit", "Meal kit")))
    slug = serializers.CharField()
    name_en = serializers.CharField()
    name_sw = serializers.CharField(allow_null=True)
    unit_price_kes = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=1, max_value=99)
    line_total_kes = serializers.IntegerField(min_value=1)
    parts = OrderLinePartSerializer(many=True, help_text="Kit lines: the kit's parts; else empty.")


class OrderAddressSerializer(serializers.Serializer):
    """Snapshot of the delivery address at placement (editing or deleting the saved
    address later does not change it)."""

    label = serializers.CharField(allow_blank=True)
    address_text = serializers.CharField()
    landmark = serializers.CharField(allow_blank=True)
    latitude = serializers.DecimalField(max_digits=9, decimal_places=6)
    longitude = serializers.DecimalField(max_digits=9, decimal_places=6)


class OrderSlotSerializer(serializers.Serializer):
    """The booked slot, as it was at placement (no availability flag)."""

    date = serializers.DateField()
    starts_at = serializers.DateTimeField()
    ends_at = serializers.DateTimeField()


class OrderDeliverySerializer(serializers.Serializer):
    zone = ZoneRefSerializer()
    mode = serializers.ChoiceField(choices=DeliveryZone.Mode.choices)
    slot = OrderSlotSerializer(allow_null=True, help_text="Slot zones: the booked slot; else null.")
    eta_min_minutes = serializers.IntegerField(
        min_value=1,
        allow_null=True,
        help_text="Fast zones: the zone's arrival estimate copied at placement (no Google call "
        "while placing); null for slot zones.",
    )
    eta_max_minutes = serializers.IntegerField(min_value=1, allow_null=True)


class OrderStatusEventSerializer(serializers.Serializer):
    """What the customer sees of the history: status and time only (no staff notes)."""

    status = serializers.ChoiceField(choices=ORDER_STATUSES)
    changed_at = serializers.DateTimeField()


class OrderSerializer(serializers.Serializer):
    reference = serializers.RegexField(
        r"^SF-[0-9A-HJKMNP-TV-Z]{8}$",
        help_text="Public order reference (A-7), e.g. SF-7K3M9QX2. Unguessable; use it in URLs.",
    )
    status = serializers.ChoiceField(choices=ORDER_STATUSES)
    payment_timing = serializers.ChoiceField(choices=PAYMENT_TIMINGS)
    reserved_until = serializers.DateTimeField(
        allow_null=True,
        help_text="Pay now: when the stock hold ends (placement + payment_hold_minutes, A-1); "
        "kept after the order moves on. Show a countdown only while status is "
        "awaiting_payment. Pay on delivery: null.",
    )
    placed_at = serializers.DateTimeField()
    address = OrderAddressSerializer()
    delivery = OrderDeliverySerializer()
    lines = OrderLineSerializer(many=True)
    totals = OrderTotalsSerializer()
    history = OrderStatusEventSerializer(
        many=True, help_text="Oldest first; the first is placement."
    )


class OrderSummarySerializer(serializers.Serializer):
    reference = serializers.RegexField(r"^SF-[0-9A-HJKMNP-TV-Z]{8}$")
    status = serializers.ChoiceField(choices=ORDER_STATUSES)
    payment_timing = serializers.ChoiceField(choices=PAYMENT_TIMINGS)
    reserved_until = serializers.DateTimeField(
        allow_null=True,
        help_text="As on Order: pay now only; countdown only while awaiting_payment.",
    )
    placed_at = serializers.DateTimeField()
    item_count = serializers.IntegerField(min_value=1, help_text="Sum of line quantities.")
    total_kes = serializers.IntegerField(min_value=0)


class PaginatedOrderSummaryListSerializer(serializers.Serializer):
    """Same page shape as the catalogue lists (apps.core.pagination)."""

    count = serializers.IntegerField(min_value=0)
    next = serializers.CharField(
        allow_null=True, help_text="Relative link, e.g. /api/v1/orders?page=2."
    )
    previous = serializers.CharField(allow_null=True)
    results = OrderSummarySerializer(many=True)

"""Orders API shapes (Phase 6 contract v0.4.1; Phase 7 payments v0.5.0, docs/PHASE_7_PLAN.md §3).

Money is whole
Kenyan shillings (integers) everywhere.
"""

from rest_framework import serializers

from apps.delivery.models import DeliveryZone
from apps.delivery.serializers import ZoneRefSerializer

from .models import MAX_PAYMENT_CODES, MPESA_CODE_PATTERN

ORDER_STATUSES = (
    ("awaiting_payment", "Waiting for payment (pay now)"),
    ("awaiting_verification", "Payment code sent; staff are checking it (v0.5.0)"),
    ("confirmed", "Confirmed (pay on delivery, or pay now once staff found the payment)"),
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
# What a customer sees of a payment (v0.5.0, plan §3.3). Staff-only details (who
# checked it, the amount received, the payer's number, refund records, reasons)
# are never in the API.
PAYMENT_STATUSES = (
    ("awaiting_verification", "Code received; staff are checking it"),
    ("paid", "Found on the M-Pesa statement with the exact amount"),
    ("rejected", "Not found on the M-Pesa statement"),
    ("late", "Received after the order expired or was cancelled; being checked, never revives it"),
    ("refund_due", "Money received for an order that cannot go ahead; we will send it back"),
    ("refunded", "The money was sent back"),
)
# Order-level payment status: the first of these that any of the order's codes
# has (so a refund due is never hidden behind a later code; review H-2).
PAYMENT_STATUS_PRECEDENCE = (
    "refund_due",
    "paid",
    "awaiting_verification",
    "late",
    "refunded",
    "rejected",
)
PAYMENT_METHODS = (("pochi_la_biashara", "M-Pesa Pochi la Biashara"),)


class SubmitPaymentSerializer(serializers.Serializer):
    mpesa_code = serializers.CharField(
        max_length=40,
        help_text="The M-Pesa confirmation code from the customer's message. Spaces are "
        "removed and letters made capital before it is checked, so `test 1234ab` is "
        "`TEST1234AB`; after that it must be exactly 10 letters and digits.",
    )


class OrderPaymentSerializer(serializers.Serializer):
    """One M-Pesa code sent for an order (v0.5.0)."""

    mpesa_code = serializers.RegexField(
        MPESA_CODE_PATTERN, help_text="As stored: no spaces, capital letters."
    )
    status = serializers.ChoiceField(choices=PAYMENT_STATUSES)
    submitted_at = serializers.DateTimeField()
    decided_at = serializers.DateTimeField(
        allow_null=True,
        help_text="When staff last decided on this code (paid, rejected, refund_due or "
        "refunded); null while it is awaiting_verification or late.",
    )


class PaymentInstructionsSerializer(serializers.Serializer):
    """How to pay a pay-now order with Pochi la Biashara (ADR-0012, v0.5.0)."""

    method = serializers.ChoiceField(choices=PAYMENT_METHODS)
    pochi_number = serializers.RegexField(
        r"^0[17][0-9]{8}$", help_text="The business's Pochi la Biashara number (10 digits)."
    )
    pochi_name = serializers.CharField(
        max_length=60,
        help_text="The name M-Pesa shows for that number. Personal data of the owner: keep it "
        "and the number out of logs and analytics.",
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
        "kept after the order moves on. A rejected code gives a new payment_hold_minutes from "
        "the rejection (P7-3, v0.5.0), so it can move later. Show a countdown only while status "
        "is awaiting_payment. Pay on delivery: null.",
    )
    placed_at = serializers.DateTimeField()
    address = OrderAddressSerializer()
    delivery = OrderDeliverySerializer()
    lines = OrderLineSerializer(many=True)
    totals = OrderTotalsSerializer()
    history = OrderStatusEventSerializer(
        many=True, help_text="Oldest first; the first is placement."
    )
    payment_status = serializers.ChoiceField(
        choices=PAYMENT_STATUSES,
        allow_null=True,
        help_text="v0.5.0: the order's payment status, null when no code was sent: the first "
        "of refund_due, paid, awaiting_verification, late, refunded, rejected that any of "
        "its codes has (so a refund due is never hidden by a later code).",
    )
    payments = OrderPaymentSerializer(
        many=True,
        help_text="v0.5.0: every M-Pesa code sent for this order, newest first ([] when none).",
    )
    payment_attempts_left = serializers.IntegerField(
        allow_null=True,
        min_value=0,
        max_value=MAX_PAYMENT_CODES,
        help_text="v0.5.0, pay now only (null for pay on delivery): 3 minus the codes staff "
        "rejected (P7-3); a reopened code gives its one back; late codes do not use one. It "
        "keeps its value after the order ends: 0 on a cancelled order means the third "
        "rejection cancelled it. New codes are accepted only while awaiting_payment.",
    )
    payment_instructions = PaymentInstructionsSerializer(
        allow_null=True,
        help_text="v0.5.0: present only while a pay-now order is awaiting_payment, before "
        "reserved_until, and a Pochi number is set; otherwise null (never a placeholder "
        "number). Read live from the store's setting (superuser only). Pay exactly "
        "totals.total_kes and keep the order reference with the M-Pesa message.",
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
    payment_status = serializers.ChoiceField(
        choices=PAYMENT_STATUSES,
        allow_null=True,
        help_text="v0.5.0: as Order.payment_status (order-level, by precedence), null when none.",
    )


class PaginatedOrderSummaryListSerializer(serializers.Serializer):
    """Same page shape as the catalogue lists (apps.core.pagination)."""

    count = serializers.IntegerField(min_value=0)
    next = serializers.CharField(
        allow_null=True, help_text="Relative link, e.g. /api/v1/orders?page=2."
    )
    previous = serializers.CharField(allow_null=True)
    results = OrderSummarySerializer(many=True)

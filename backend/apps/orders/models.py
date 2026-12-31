"""Orders (Phase 6; docs/PHASE_6_PLAN.md §5.1–5.4, A-1…A-7).

An order is a snapshot: lines keep name, price and kit parts as they were, and
the delivery address is copied, so later catalogue or address changes never
alter it. Money is whole KES. Status changes only through
``apps.orders.services.transition`` (A-5); its history is append-only.
"""

import secrets

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Now

# Crockford base32 without I, L, O, U (A-7).
REFERENCE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
REFERENCE_LENGTH = 8
REFERENCE_REGEX = r"^SF-[0-9A-HJKMNP-TV-Z]{8}$"


def new_reference() -> str:
    """SF- + 8 random characters (40 bits). Unique by constraint; the creating
    service makes a new one if it ever collides."""
    return "SF-" + "".join(secrets.choice(REFERENCE_ALPHABET) for _ in range(REFERENCE_LENGTH))


ORDER_STATUS_VALUES = [
    "awaiting_payment",
    "awaiting_verification",
    "confirmed",
    "preparing",
    "out_for_delivery",
    "delivered",
    "cancelled",
    "expired",
]
# Phase 7 payments (contract v0.5.0): an M-Pesa confirmation code after spaces
# are removed and a-z made capital; at most 3 codes per pay-now order (P7-3).
MPESA_CODE_PATTERN = r"^[A-Z0-9]{10}$"
MAX_PAYMENT_CODES = 3

# Placement writes the first event: pay now waits for payment, pay on delivery
# is confirmed at once.
PLACEMENT_STATUSES = ["awaiting_payment", "confirmed"]


class Order(models.Model):
    class Status(models.TextChoices):
        AWAITING_PAYMENT = "awaiting_payment", "Waiting for payment"
        # Phase 7 (contract v0.5.0): a code was sent; staff are checking it. The
        # stock hold no longer expires (P7-4).
        AWAITING_VERIFICATION = "awaiting_verification", "Checking payment"
        CONFIRMED = "confirmed", "Confirmed"
        PREPARING = "preparing", "Being prepared"
        OUT_FOR_DELIVERY = "out_for_delivery", "Out for delivery"
        DELIVERED = "delivered", "Delivered"
        CANCELLED = "cancelled", "Cancelled"
        EXPIRED = "expired", "Expired (not paid in time)"

    class PaymentTiming(models.TextChoices):
        PAY_NOW = "pay_now", "Pay now"
        PAY_ON_DELIVERY = "pay_on_delivery", "Pay on delivery"

    class Mode(models.TextChoices):
        FAST = "fast", "Fast"
        SLOTS = "slots", "Time slot"

    reference = models.CharField(max_length=11, unique=True, default=new_reference, editable=False)
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="orders"
    )
    # 25: "awaiting_verification" has 21 letters (Phase 7).
    status = models.CharField(max_length=25, choices=Status.choices, editable=False)
    payment_timing = models.CharField(max_length=20, choices=PaymentTiming.choices)
    reserved_until = models.DateTimeField(
        null=True, blank=True, help_text="Pay now: when the stock hold ends (A-1)."
    )

    # Delivery address, copied at placement (the saved address may change later).
    address = models.ForeignKey(
        "delivery.Address", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    address_label = models.CharField(max_length=40, blank=True)
    address_text = models.CharField(max_length=240)
    address_landmark = models.CharField(max_length=240, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6)
    longitude = models.DecimalField(max_digits=9, decimal_places=6)

    zone = models.ForeignKey("delivery.DeliveryZone", on_delete=models.PROTECT, related_name="+")
    delivery_mode = models.CharField(max_length=10, choices=Mode.choices)
    slot = models.ForeignKey(
        "delivery.DeliverySlot",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="orders",
    )
    slot_starts_at = models.DateTimeField(null=True, blank=True)
    slot_ends_at = models.DateTimeField(null=True, blank=True)
    eta_min_minutes = models.PositiveSmallIntegerField(null=True, blank=True)
    eta_max_minutes = models.PositiveSmallIntegerField(null=True, blank=True)

    subtotal_kes = models.PositiveIntegerField()
    kit_savings_kes = models.PositiveIntegerField(default=0)
    delivery_fee_kes = models.PositiveIntegerField()
    total_kes = models.PositiveIntegerField()

    idempotency_key = models.UUIDField(editable=False)
    request_hash = models.CharField(max_length=64, editable=False)

    placed_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-placed_at", "-id")
        # Staff change status only through admin actions that call
        # orders.services.transition() (plan §5.4); these gate the actions.
        permissions = [
            ("advance_order", "Can move orders along (preparing, out for delivery, delivered)"),
            ("cancel_order", "Can cancel orders (their stock comes back)"),
        ]
        indexes = [
            models.Index(fields=["customer", "-placed_at"], name="order_customer_idx"),
            # Expiry: overdue pay-now holds (command and lazy expiry).
            models.Index(
                fields=["reserved_until"],
                condition=Q(status="awaiting_payment"),
                name="order_awaiting_hold_idx",
            ),
            models.Index(fields=["status", "-placed_at"], name="order_status_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["customer", "idempotency_key"], name="order_unique_customer_key"
            ),
            models.CheckConstraint(
                condition=Q(reference__regex=REFERENCE_REGEX), name="order_reference_format"
            ),
            models.CheckConstraint(
                condition=Q(status__in=ORDER_STATUS_VALUES),
                name="order_status_valid",
            ),
            models.CheckConstraint(
                condition=Q(payment_timing__in=["pay_now", "pay_on_delivery"]),
                name="order_payment_timing_valid",
            ),
            # A-1: only pay-now orders have a hold end; pay on delivery holds until
            # delivered or cancelled.
            models.CheckConstraint(
                condition=(Q(payment_timing="pay_now") & Q(reserved_until__isnull=False))
                | (Q(payment_timing="pay_on_delivery") & Q(reserved_until__isnull=True)),
                name="order_hold_matches_payment_timing",
            ),
            # Only pay-now orders wait for payment.
            models.CheckConstraint(
                condition=~Q(status="awaiting_payment") | Q(payment_timing="pay_now"),
                name="order_awaiting_payment_is_pay_now",
            ),
            # A pay-on-delivery code never changes the order's status (plan §3.2).
            models.CheckConstraint(
                condition=~Q(status="awaiting_verification") | Q(payment_timing="pay_now"),
                name="order_awaiting_verification_is_pay_now",
            ),
            models.CheckConstraint(
                condition=Q(delivery_mode__in=["fast", "slots"]), name="order_mode_valid"
            ),
            models.CheckConstraint(
                condition=(
                    Q(delivery_mode="slots")
                    & Q(slot__isnull=False)
                    & Q(slot_starts_at__isnull=False)
                    & Q(slot_ends_at__isnull=False)
                )
                | (
                    Q(delivery_mode="fast")
                    & Q(slot__isnull=True)
                    & Q(slot_starts_at__isnull=True)
                    & Q(slot_ends_at__isnull=True)
                ),
                name="order_slot_matches_mode",
            ),
            models.CheckConstraint(
                condition=Q(total_kes=F("subtotal_kes") + F("delivery_fee_kes")),
                name="order_total_adds_up",
            ),
            models.CheckConstraint(condition=~Q(address_text=""), name="order_address_set"),
            # Only pay-now orders can run out of payment time (defence in depth).
            models.CheckConstraint(
                condition=~Q(status="expired") | Q(payment_timing="pay_now"),
                name="order_expired_is_pay_now",
            ),
            models.CheckConstraint(
                condition=Q(latitude__gte=-90) & Q(latitude__lte=90), name="order_latitude_range"
            ),
            models.CheckConstraint(
                condition=Q(longitude__gte=-180) & Q(longitude__lte=180),
                name="order_longitude_range",
            ),
        ]

    def __str__(self) -> str:
        return self.reference


class OrderLine(models.Model):
    """One basket line as ordered: a snapshot, never changed afterwards."""

    class Kind(models.TextChoices):
        PRODUCT = "product", "Product"
        MEAL_KIT = "meal_kit", "Meal kit"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="lines")
    position = models.PositiveSmallIntegerField()
    kind = models.CharField(max_length=10, choices=Kind.choices)
    product = models.ForeignKey(
        "catalogue.Product", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    meal_kit = models.ForeignKey(
        "catalogue.MealKit", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    slug = models.CharField(max_length=120)
    name_en = models.CharField(max_length=120)
    name_sw = models.CharField(max_length=120, blank=True)
    unit_price_kes = models.PositiveIntegerField()
    quantity = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(99)]
    )
    line_total_kes = models.PositiveIntegerField()
    kit_saving_kes = models.PositiveIntegerField(default=0)
    # Kit lines: [{"slug", "name_en", "name_sw", "quantity"}] as at placement.
    parts = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ("order", "position")
        constraints = [
            models.UniqueConstraint(fields=["order", "position"], name="orderline_unique_position"),
            models.CheckConstraint(
                condition=(Q(kind="product") & Q(product__isnull=False) & Q(meal_kit__isnull=True))
                | (Q(kind="meal_kit") & Q(meal_kit__isnull=False) & Q(product__isnull=True)),
                name="orderline_one_item",
            ),
            models.CheckConstraint(
                condition=Q(quantity__gte=1) & Q(quantity__lte=99), name="orderline_quantity_range"
            ),
            models.CheckConstraint(
                condition=Q(unit_price_kes__gte=1), name="orderline_price_positive"
            ),
            models.CheckConstraint(
                condition=Q(line_total_kes=F("unit_price_kes") * F("quantity")),
                name="orderline_total_adds_up",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.quantity} × {self.name_en}"


class OrderReservation(models.Model):
    """Units of one product held by one order (kits count their parts). Released
    once (cancelled or expired) or consumed once (delivered), never both (A-2)."""

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="reservations")
    product = models.ForeignKey("catalogue.Product", on_delete=models.PROTECT, related_name="+")
    quantity = models.PositiveIntegerField()
    released_at = models.DateTimeField(null=True, blank=True, editable=False)
    consumed_at = models.DateTimeField(null=True, blank=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("order", "product_id")
        indexes = [
            # "Units held by open orders" for the stock-count form.
            models.Index(
                fields=["product"],
                condition=Q(released_at__isnull=True, consumed_at__isnull=True),
                name="reservation_open_idx",
            )
        ]
        constraints = [
            models.UniqueConstraint(fields=["order", "product"], name="reservation_unique_product"),
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="reservation_quantity_positive"
            ),
            models.CheckConstraint(
                condition=Q(released_at__isnull=True) | Q(consumed_at__isnull=True),
                name="reservation_not_released_and_consumed",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.order}: {self.quantity} × {self.product}"


class OrderStatusEvent(models.Model):
    """One status change. Append-only (database trigger, migration 0002)."""

    class ActorKind(models.TextChoices):
        CUSTOMER = "customer", "Customer"
        STAFF = "staff", "Staff"
        SYSTEM = "system", "System"

    class Source(models.TextChoices):
        API = "api", "API"
        ADMIN = "admin", "Admin"
        COMMAND = "command", "Command"

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="events")
    from_status = models.CharField(max_length=25, blank=True, help_text="Empty for placement.")
    to_status = models.CharField(max_length=25, choices=Order.Status.choices)
    changed_at = models.DateTimeField(db_default=Now(), editable=False)
    actor_kind = models.CharField(max_length=10, choices=ActorKind.choices)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    source = models.CharField(max_length=10, choices=Source.choices)
    reason = models.CharField(max_length=40, blank=True)
    note = models.CharField(
        max_length=500, blank=True, help_text="Staff only; never shown to customers."
    )

    class Meta:
        # By id: per-order writes are serialised by the order row lock, so id
        # order is change order even if the wall clock steps back.
        ordering = ("order", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(to_status__in=ORDER_STATUS_VALUES), name="status_event_to_valid"
            ),
            # Empty from_status only for placement, and only into a placement status.
            models.CheckConstraint(
                condition=(Q(from_status="") & Q(to_status__in=PLACEMENT_STATUSES))
                | (Q(from_status__in=ORDER_STATUS_VALUES) & ~Q(from_status=F("to_status"))),
                name="status_event_from_valid",
            ),
            models.CheckConstraint(
                condition=Q(actor_kind__in=["customer", "staff", "system"]),
                name="status_event_actor_kind_valid",
            ),
            models.CheckConstraint(
                condition=Q(source__in=["api", "admin", "command"]),
                name="status_event_source_valid",
            ),
            # System changes have no user; customer and staff changes name one.
            models.CheckConstraint(
                condition=(Q(actor_kind="system") & Q(actor__isnull=True))
                | (~Q(actor_kind="system") & Q(actor__isnull=False)),
                name="status_event_actor_matches_kind",
            ),
            # Cancelling and expiring always say why (A-5).
            models.CheckConstraint(
                condition=~Q(to_status__in=["cancelled", "expired"]) | ~Q(reason=""),
                name="status_event_reason_for_cancel_expire",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.order}: {self.from_status or '—'} → {self.to_status}"

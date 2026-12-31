"""Payments (Phase 7 B1; docs/PHASE_7_PLAN.md §3, §5; ADR-0012; contract v0.5.0).

Launch payments are M-Pesa **Pochi la Biashara, checked by staff** against the
business statement (ADR-0012). Nothing here moves money or marks a payment paid
by itself: only a named staff member does, in admin (P7-6, D-107).

Database rules (so a bug cannot store what must never happen):

- an M-Pesa code is stored cleaned and is **unique for good** across all
  payments, rejected ones included;
- the amount expected is copied from the order and can never be edited; a
  payment is ``paid`` only when the amount received equals it;
- at most one ``paid`` payment per order; one code waiting and one late code
  waiting per order at a time;
- payments are never deleted; their history (``PaymentEvent``) is append-only;
- the payer's phone lives only on ``Payment`` (never in the history), so it can
  be removed at account deletion (plan §8).
"""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Now

from apps.orders.models import MPESA_CODE_PATTERN

PAYMENT_STATUS_VALUES = [
    "awaiting_verification",
    "paid",
    "rejected",
    "late",
    "refund_due",
    "refunded",
]
WAITING_STATUSES = ["awaiting_verification", "late"]


class Payment(models.Model):
    """One M-Pesa code sent for an order (by the customer, or later the rider)."""

    class Status(models.TextChoices):
        AWAITING_VERIFICATION = "awaiting_verification", "Waiting for staff"
        PAID = "paid", "Paid"
        REJECTED = "rejected", "Rejected (not found)"
        LATE = "late", "Late (order had ended): waiting for staff"
        REFUND_DUE = "refund_due", "Refund due"
        REFUNDED = "refunded", "Refunded"

    class Source(models.TextChoices):
        CUSTOMER = "customer", "Customer (website)"
        RIDER = "rider", "Rider (at the door)"
        STAFF = "staff", "Staff (moved or typed in admin)"

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="payments")
    mpesa_code = models.CharField(
        max_length=10, unique=True, help_text="Cleaned: no spaces, capital letters."
    )
    status = models.CharField(max_length=25, choices=Status.choices)
    late = models.BooleanField(
        default=False,
        help_text="Received after the order had expired or was cancelled: it never revives it.",
    )
    used_attempt = models.BooleanField(
        default=False,
        help_text="Rejected while the order waited for it, so it used one of the 3 tries "
        "(a reopen or a move gives it back; contract v0.5.0).",
    )
    amount_expected_kes = models.PositiveIntegerField(
        editable=False, help_text="The order total when the code was sent (never edited)."
    )
    amount_received_kes = models.PositiveIntegerField(
        null=True, blank=True, help_text="Typed by staff from the M-Pesa statement."
    )
    payer_phone = models.CharField(
        max_length=20,
        blank=True,
        help_text="Only if the customer confirmed it for a refund (D-107). Removed when the "
        "account is deleted.",
    )
    pochi_number_shown = models.CharField(
        max_length=10, blank=True, editable=False, help_text="The Pochi number the order showed."
    )
    source = models.CharField(max_length=10, choices=Source.choices)
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    idempotency_key = models.UUIDField(null=True, blank=True, editable=False)
    request_hash = models.CharField(max_length=64, blank=True, editable=False)
    submitted_at = models.DateTimeField(db_default=Now(), editable=False)
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("submitted_at", "id")  # the staff queue: oldest first
        permissions = [
            ("verify_payment", "Can check payments (mark paid, reject, reopen)"),
            ("close_refund", "Can record a refund as sent (superuser)"),
            ("move_payment", "Can move a code to another order (superuser)"),
        ]
        indexes = [
            models.Index(
                fields=["submitted_at"],
                condition=Q(status__in=WAITING_STATUSES),
                name="payment_waiting_idx",
            ),
            models.Index(fields=["order", "-submitted_at"], name="payment_order_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(mpesa_code__regex=MPESA_CODE_PATTERN), name="payment_code_clean"
            ),
            models.CheckConstraint(
                condition=Q(status__in=PAYMENT_STATUS_VALUES), name="payment_status_valid"
            ),
            models.CheckConstraint(
                condition=Q(source__in=["customer", "rider", "staff"]),
                name="payment_source_valid",
            ),
            models.CheckConstraint(
                condition=~Q(status="paid")
                | (
                    Q(amount_received_kes__isnull=False)
                    & Q(amount_received_kes=F("amount_expected_kes"))
                ),
                name="payment_paid_amount_matches",
            ),
            # Staff have decided exactly when the code is no longer waiting.
            models.CheckConstraint(
                condition=(Q(status__in=WAITING_STATUSES) & Q(decided_at__isnull=True))
                | (~Q(status__in=WAITING_STATUSES) & Q(decided_at__isnull=False)),
                name="payment_decided_when_not_waiting",
            ),
            # A late code waits as "late"; an ordinary code as "awaiting_verification".
            models.CheckConstraint(
                condition=~Q(status="late") | Q(late=True), name="payment_late_status_is_late"
            ),
            models.UniqueConstraint(
                fields=["order"], condition=Q(status="paid"), name="payment_one_paid_per_order"
            ),
            models.UniqueConstraint(
                fields=["order"],
                condition=Q(status="awaiting_verification"),
                name="payment_one_waiting_per_order",
            ),
            models.UniqueConstraint(
                fields=["order"], condition=Q(status="late"), name="payment_one_late_waiting"
            ),
            models.UniqueConstraint(
                fields=["submitted_by", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="payment_unique_key",
            ),
        ]

    def __str__(self) -> str:
        # No code in str(): it goes into the admin change log (SEC-B1-08).
        return f"Payment for {self.order.reference} ({self.get_status_display()})"


class PaymentEvent(models.Model):
    """One change to a payment. Append-only (database trigger, migration 0002).
    Never holds the payer's phone (plan §8)."""

    class Action(models.TextChoices):
        SUBMITTED = "submitted", "Code sent"
        VERIFIED = "verified", "Marked paid"
        REJECTED = "rejected", "Rejected (not found)"
        REOPENED = "reopened", "Reopened (rejected too early)"
        MOVED_OUT = "moved_out", "Moved to another order"
        MOVED_IN = "moved_in", "Moved here from another order"
        REFUND_DUE = "refund_due", "Refund due"
        REFUNDED = "refunded", "Refund sent"
        ORDER_CANCELLED = "order_cancelled", "Order cancelled while checking"

    payment = models.ForeignKey(Payment, on_delete=models.PROTECT, related_name="events")
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    other_order = models.ForeignKey(
        "orders.Order",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="For a move: the order the code came from or went to.",
    )
    action = models.CharField(max_length=20, choices=Action.choices)
    from_status = models.CharField(max_length=25, blank=True)
    to_status = models.CharField(max_length=25, choices=Payment.Status.choices)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="Empty for a system change.",
    )
    amount_received_kes = models.PositiveIntegerField(null=True, blank=True)
    reason = models.CharField(max_length=40, blank=True)
    note = models.CharField(
        max_length=500,
        blank=True,
        help_text="Staff only. Never write personal details here: it can never be edited.",
    )
    changed_at = models.DateTimeField(db_default=Now(), editable=False)

    class Meta:
        ordering = ("payment", "id")
        constraints = [
            models.CheckConstraint(
                condition=Q(to_status__in=PAYMENT_STATUS_VALUES), name="payment_event_to_valid"
            ),
            models.CheckConstraint(
                condition=(Q(action="submitted") & Q(from_status=""))
                | (~Q(action="submitted") & Q(from_status__in=PAYMENT_STATUS_VALUES)),
                name="payment_event_from_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.order.reference}: {self.get_action_display()}"


class PaymentRefusal(models.Model):
    """A code the API refused (a 409), listed for staff once per customer, order
    and code, so money that was really sent is found and refunded (contract
    v0.5.0). It never tells the customer whose order used a code."""

    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    order = models.ForeignKey("orders.Order", on_delete=models.PROTECT, related_name="+")
    mpesa_code = models.CharField(max_length=10)
    reason = models.CharField(max_length=40, help_text="The 409 code the customer got.")
    times = models.PositiveIntegerField(default=1)
    first_at = models.DateTimeField(db_default=Now(), editable=False)
    last_at = models.DateTimeField(db_default=Now())
    checked_at = models.DateTimeField(null=True, blank=True)
    checked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
    )

    class Meta:
        verbose_name = "refused code"
        verbose_name_plural = "refused codes"
        ordering = ("checked_at", "first_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["customer", "order", "mpesa_code"], name="payment_refusal_once"
            ),
            models.CheckConstraint(
                condition=Q(mpesa_code__regex=MPESA_CODE_PATTERN), name="payment_refusal_code_clean"
            ),
        ]

    def __str__(self) -> str:
        return f"Refused code for {self.order.reference} ({self.reason})"

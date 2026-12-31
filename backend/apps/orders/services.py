"""Order status changes and stock holds (Phase 6 plan §5.2 and §5.4; A-2, A-3, A-5).

Rules:

- ``transition()`` is the **only** code that changes ``Order.status``. It locks
  the order row, checks the transition table, updates the status with a
  conditional update (``WHERE status = from``), writes the status event and,
  in the same transaction, releases (cancelled, expired) or consumes (delivered)
  the order's reservations.
- Lock order on every path: see backend/documentation/database/DATABASE.md,
  "Locks and lock order" (the one authoritative table). ``transition()`` takes
  the order lock first, then stock rows in product-id order, so it fits.
- A pay-now order may take a payment only while it is ``awaiting_payment`` and
  the clock, read **after** the order lock is taken, is before
  ``reserved_until`` (``payment_window_open``). Expiry needs the exact opposite
  under the same lock, so whichever commits first wins (A-3). Payment itself is
  Phase 7; a late payment never revives an expired order.
- Expiry runs one short transaction per order with ``skip_locked``: an order
  someone else is handling is left alone, and no stock lock is ever held while
  waiting for an order lock.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from apps.inventory import services as stock
from apps.inventory.models import StockMovement

from .models import Order, OrderReservation, OrderStatusEvent

logger = logging.getLogger(__name__)

S = Order.Status

# The single table of allowed changes. Phase 7 (contract v0.5.0, plan §3.3):
# a code moves a pay-now order to awaiting_verification; staff then confirm it
# (paid), send it back to awaiting_payment with a new hold (rejected or moved),
# or cancel it. While staff check, it never expires (P7-4).
TRANSITIONS: dict[str, frozenset[str]] = {
    S.AWAITING_PAYMENT: frozenset({S.CANCELLED, S.EXPIRED, S.AWAITING_VERIFICATION}),
    S.AWAITING_VERIFICATION: frozenset({S.CONFIRMED, S.AWAITING_PAYMENT, S.CANCELLED}),
    S.CONFIRMED: frozenset({S.PREPARING, S.CANCELLED}),
    S.PREPARING: frozenset({S.OUT_FOR_DELIVERY, S.CANCELLED}),
    S.OUT_FOR_DELIVERY: frozenset({S.DELIVERED, S.CANCELLED}),
    S.DELIVERED: frozenset(),  # sold: never cancelled (stock stays consumed)
    S.CANCELLED: frozenset(),
    S.EXPIRED: frozenset(),  # a late payment never revives it (A-3)
}
# Who may make each change. Phase 6 has no customer status change (contract
# v0.4.0 has no customer cancel); only the system expires (A-1).
ALLOWED_ACTORS: dict[str, frozenset[str]] = {
    # The customer sends a code; staff reopen or move one in (B1 M3).
    S.AWAITING_VERIFICATION: frozenset({"customer", "staff"}),
    # Only staff decide on a payment (P7-6): paid, or back to waiting.
    S.CONFIRMED: frozenset({"staff"}),
    S.AWAITING_PAYMENT: frozenset({"staff"}),
    S.EXPIRED: frozenset({"system"}),
    S.CANCELLED: frozenset({"staff", "system"}),
    S.PREPARING: frozenset({"staff"}),
    S.OUT_FOR_DELIVERY: frozenset({"staff"}),
    S.DELIVERED: frozenset({"staff"}),
}
RELEASE_REASON = {
    S.CANCELLED: StockMovement.Reason.ORDER_CANCELLED,
    S.EXPIRED: StockMovement.Reason.ORDER_EXPIRED,
}
EXPIRY_REASON = "payment_time_ended"
# Staff choose one of these when cancelling (M4 review L3: a fixed list, not free text).
CANCEL_REASONS = (
    ("customer_asked", "The customer asked to cancel"),
    ("items_unavailable", "Items are not available"),
    ("cannot_deliver", "We cannot deliver to the address"),
    ("duplicate", "Duplicate order"),
    ("other", "Other (explain in the note)"),
)


class TransitionError(Exception):
    """A status change that cannot be made; ``code`` is stable for callers."""

    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Actor:
    kind: str  # customer | staff | system
    user: object | None
    source: str  # api | admin | command

    def __post_init__(self) -> None:
        if self.kind not in ("customer", "staff", "system"):
            raise ValueError(f"unknown actor kind {self.kind!r}")
        if self.source not in ("api", "admin", "command"):
            raise ValueError(f"unknown source {self.source!r}")
        if (self.kind == "system") != (self.user is None):
            raise ValueError("system actors have no user; customers and staff have one")
        if self.user is not None and not getattr(self.user, "pk", None):
            raise ValueError("actor user must be a saved user")


SYSTEM_COMMAND = Actor("system", None, "command")
SYSTEM_API = Actor("system", None, "api")


def payment_window_open(order: Order, now=None) -> bool:
    """A-3: may this order take a payment now? Call with the order row locked and
    ``now`` read after the lock (the default)."""
    now = now or timezone.now()
    return (
        order.status == S.AWAITING_PAYMENT
        and order.reserved_until is not None
        and now < order.reserved_until
    )


def _lock_order(order_id: int, *, skip_locked: bool = False) -> Order | None:
    return Order.objects.select_for_update(skip_locked=skip_locked).filter(pk=order_id).first()


def transition(
    order: Order | int,
    to_status: str,
    actor: Actor,
    *,
    reason: str = "",
    note: str = "",
    now=None,
) -> Order:
    """Move an order to ``to_status``, or raise TransitionError (nothing written).

    ``now``: a caller that already holds the order lock and decided on the
    payment window with one clock reading passes it, so both decisions agree
    (a hold must not end between them)."""
    order_id = order if isinstance(order, int) else order.pk
    with transaction.atomic():
        locked = _lock_order(order_id)
        if locked is None:
            raise TransitionError("That order does not exist.", "not_found")
        from_status = locked.status
        if to_status not in TRANSITIONS.get(from_status, frozenset()):
            raise TransitionError(
                f"An order that is {locked.get_status_display().lower()} cannot become "
                f"{S(to_status).label.lower() if to_status in S.values else to_status}.",
                "transition_not_allowed",
            )
        if actor.kind not in ALLOWED_ACTORS.get(to_status, frozenset()):
            raise TransitionError("You cannot make this change.", "actor_not_allowed")
        reason = reason.strip()
        if to_status in (S.CANCELLED, S.EXPIRED) and not reason:
            raise TransitionError("Say why (a reason is required).", "reason_required")
        if len(reason) > 40:
            raise TransitionError("The reason code is too long (40 characters).", "reason_too_long")
        now = now or timezone.now()  # read after the lock (A-3)
        if to_status == S.EXPIRED:
            if payment_window_open(locked, now):
                raise TransitionError("The payment time has not ended yet.", "hold_not_ended")
        if to_status == S.AWAITING_VERIFICATION and not payment_window_open(locked, now):
            # A-3 under the same lock as expiry: a code after the hold ran out is late.
            raise TransitionError("The payment time has ended.", "payment_window_closed")
        if to_status == S.CONFIRMED and from_status == S.AWAITING_VERIFICATION:
            from apps.payments.models import Payment  # payments depends on orders

            if not Payment.objects.filter(order=locked, status=Payment.Status.PAID).exists():
                # Never confirmed without a payment staff marked paid (ADR-0012).
                raise TransitionError("No payment for this order is marked paid.", "not_paid")
        changed_at = timezone.now()
        update = {"status": to_status, "updated_at": changed_at}
        if to_status == S.AWAITING_PAYMENT:
            # P7-3: the only place a new payment window is set.
            from apps.store.models import StoreSettings

            minutes = StoreSettings.current().payment_hold_minutes
            update["reserved_until"] = changed_at + timedelta(minutes=minutes)
        changed = Order.objects.filter(pk=order_id, status=from_status).update(**update)
        if changed != 1:  # pragma: no cover - impossible under the row lock
            raise TransitionError("The order changed meanwhile; try again.", "conflict")
        locked.status, locked.updated_at = to_status, changed_at
        if "reserved_until" in update:
            locked.reserved_until = update["reserved_until"]
        OrderStatusEvent.objects.create(
            order=locked,
            changed_at=changed_at,  # same clock as updated_at (review L9)
            from_status=from_status,
            to_status=to_status,
            actor_kind=actor.kind,
            actor=actor.user,
            source=actor.source,
            reason=reason,
            note=note[:500],
        )
        if to_status == S.CANCELLED:
            # Lock order: order, then payments, then stock (DATABASE.md). A paid
            # payment becomes refund due; one being checked stays on the list.
            from apps.payments import services as payments

            payments.order_cancelled(locked, actor.user)
        if to_status in RELEASE_REASON:
            _release_reservations(locked, RELEASE_REASON[to_status], actor.user)
        elif to_status == S.DELIVERED:
            # Lock the stock rows (product-id order, after the order: same lock
            # order) so a shelf count cannot read "held" halfway through.
            stock.lock_levels(
                OrderReservation.objects.filter(order=locked).values_list("product_id", flat=True)
            )
            _consume_reservations(locked)
    return locked


def _release_reservations(order: Order, reason: str, actor_user) -> int:
    """Only called by transition(). Returns the number of reservations released.
    Each row is released by a conditional update; stock comes back only if that
    update changed the row, and the database refuses a second release movement."""
    released = 0
    now = timezone.now()
    reservations = list(
        OrderReservation.objects.filter(order=order)
        .select_related("product")
        .order_by("product_id")  # stock rows in product-id order
    )
    for reservation in reservations:
        changed = OrderReservation.objects.filter(
            pk=reservation.pk, released_at__isnull=True, consumed_at__isnull=True
        ).update(released_at=now)
        if changed:
            stock.return_for_reservation(reservation, reason, actor=actor_user)
            released += 1
    return released


def _consume_reservations(order: Order) -> int:
    """Delivered: the held units were sold. They stay out of stock for good."""
    return OrderReservation.objects.filter(
        order=order, released_at__isnull=True, consumed_at__isnull=True
    ).update(consumed_at=timezone.now())


# --- Expiry --------------------------------------------------------------------------


def overdue_order_ids(*, product_ids: Iterable[int] | None = None) -> list[int]:
    """Pay-now orders whose hold has ended, oldest hold first. With
    ``product_ids``, only orders holding one of those products (lazy expiry)."""
    orders = Order.objects.filter(status=S.AWAITING_PAYMENT, reserved_until__lte=timezone.now())
    if product_ids is not None:
        orders = orders.filter(
            reservations__product_id__in=list(product_ids),
            reservations__released_at__isnull=True,
        )
    return list(orders.order_by("reserved_until", "id").values_list("id", flat=True).distinct())


def expire_order(order_id: int, actor: Actor = SYSTEM_COMMAND) -> bool:
    """Expire one overdue order in its own short transaction. False if someone
    else holds the order (skipped), it was paid or changed, or the hold has not
    ended (checked again after the lock)."""
    with transaction.atomic():
        locked = _lock_order(order_id, skip_locked=True)
        if locked is None or locked.status != S.AWAITING_PAYMENT:
            return False
        if payment_window_open(locked):  # clock read after the lock
            return False
        transition(locked, S.EXPIRED, actor, reason=EXPIRY_REASON)
    return True


@dataclass
class ExpiryResult:
    expired: int = 0
    failed: int = 0


def expire_overdue(
    *, product_ids: Iterable[int] | None = None, actor: Actor = SYSTEM_COMMAND
) -> ExpiryResult:
    """Expire overdue orders one transaction each. Call it outside any other
    transaction: placement runs it **before** taking the basket or stock locks,
    so lazy expiry never waits for an order lock while holding stock (plan
    Appendix B, finding 1).

    One failing order never stops the others: it is logged and counted, and the
    rest are still expired (M4 review M1). An order someone else holds (for
    example a cancel in progress) is skipped and its stock comes back when that
    other change commits; placement may briefly see it as out of stock."""
    result = ExpiryResult()
    for order_id in overdue_order_ids(product_ids=product_ids):
        try:
            if expire_order(order_id, actor):
                result.expired += 1
        except Exception:  # noqa: BLE001 - isolate one bad order; logged with traceback
            result.failed += 1
            logger.exception("Could not expire order id %s", order_id)
    if result.expired:
        logger.info("Expired %d unpaid order(s)", result.expired)
    return result

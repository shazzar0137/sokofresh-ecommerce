"""Payment services (Phase 7 B1; plan §3.3; contract v0.5.0; ADR-0012; D-107).

Every path takes the **order row lock first, then payment rows**, then stock
(DATABASE.md, "Locks and lock order"). Order status changes go only through
``orders.services.transition()``.

- ``submit_code``: a customer sends a code (P-1). Accepted only under the order
  lock; an overdue hold is expired first, so a code after the hold ran out is
  ``late`` and never revives the order (D-093). Every 409 refusal is listed for
  staff once per customer, order and code, in its own transaction.
- ``verify`` / ``found_wrong_amount`` / ``reject`` / ``reopen``: staff with the
  ``payments.verify_payment`` permission (P7-6). The amount received must equal
  the order total to be paid (plan §5); the sender's name must match the
  customer, or staff must have contacted the customer first (D-107).
- ``move`` / ``close_refund``: the superuser only (P7-6). Before a refund the
  owner confirms the payer's number with the customer and checks its M-Pesa
  name matches the payment (D-107).
- ``order_cancelled``: called by ``transition()``; a paid code becomes refund
  due, one being checked stays on the list (plan §3.3).

Nothing here moves money or marks a payment paid without a staff decision.
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass

from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from apps.orders import services as orders
from apps.orders.models import MAX_PAYMENT_CODES, Order
from apps.store.models import StoreSettings

from .gateway import get_gateway
from .models import Payment, PaymentEvent, PaymentRefusal

logger = logging.getLogger(__name__)

S = Order.Status
P = Payment.Status
FOUND = (P.PAID, P.REFUND_DUE, P.REFUNDED)
ENDED = (S.EXPIRED, S.CANCELLED)
MAX_LATE_CODES = 3  # contract v0.5.0 PD-5: per expired or cancelled order
NOT_FOUND = "payment_not_found"

# All whitespace (also no-break spaces and tabs from copy-paste) goes; only the
# letters a-z become capitals (str.upper() would turn "ß" into "SS").
_ASCII_UPPER = str.maketrans("abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ")


def clean_code(raw: str) -> str:
    """The code as stored: all whitespace removed, a-z made capital. The caller
    checks it is then exactly 10 ASCII letters and digits."""
    return "".join(raw.split()).translate(_ASCII_UPPER)


def code_is_valid(code: str) -> bool:
    return len(code) == 10 and code.isascii() and code.isalnum() and code == code.upper()


class PaymentError(Exception):
    """A staff action that cannot be done; nothing was written."""

    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Submission:
    """What P-1 answers: the order as it is now, and 201 / 200 / a problem."""

    order: Order
    created: bool = False
    problem: str | None = None  # a 409 code, or idempotency_key_reused


def _request_hash(order: Order, code: str) -> str:
    return hashlib.sha256(f"{order.pk}:{code}".encode()).hexdigest()


def _event(payment: Payment, action: str, from_status: str, actor, **extra) -> None:
    PaymentEvent.objects.create(
        payment=payment,
        order_id=payment.order_id,
        action=action,
        from_status=from_status,
        to_status=payment.status,
        actor=actor,
        **extra,
    )


def _refusal(order: Order, customer) -> str | None:
    """The first 409 that applies, in the contract's order (without the code check)."""
    if order.payment_timing == Order.PaymentTiming.PAY_ON_DELIVERY:
        return "payment_not_expected"
    payments = list(Payment.objects.filter(order=order).values_list("status", "late"))
    if any(status in FOUND for status, _ in payments):
        return "order_already_paid"
    if order.status in ENDED:
        # Only late codes count on an ended order.
        if any(status == P.LATE for status, _ in payments):
            return "payment_pending"
        sent_late = PaymentEvent.objects.filter(
            order=order, action=PaymentEvent.Action.SUBMITTED, to_status=P.LATE
        ).count()
        if sent_late >= MAX_LATE_CODES:
            return "payment_attempts_exhausted"
        return None
    if any(status == P.AWAITING_VERIFICATION for status, _ in payments):
        return "payment_pending"
    if order.status != S.AWAITING_PAYMENT:  # pragma: no cover - a paid pay-now order
        return "order_already_paid"
    return None


def _record_refusal(customer, order: Order, code: str, reason: str) -> None:
    """Listed for staff once per customer, order and code (later refusals count up)."""
    with transaction.atomic():
        refusal, created = PaymentRefusal.objects.get_or_create(
            customer=customer, order=order, mpesa_code=code, defaults={"reason": reason}
        )
        if not created:
            PaymentRefusal.objects.filter(pk=refusal.pk).update(
                times=F("times") + 1, last_at=timezone.now(), reason=reason
            )


def _expire_if_overdue(order: Order, now) -> Order:
    """Under the order lock: an overdue hold is expired first (D-098), so a code
    that arrives after the hold ran out is late (A-3). ``now`` is the one clock
    reading the caller also passes to ``transition`` (race review M1)."""
    if order.status == S.AWAITING_PAYMENT and not orders.payment_window_open(order, now):
        return orders.transition(
            order, S.EXPIRED, orders.SYSTEM_API, reason=orders.EXPIRY_REASON, now=now
        )
    return order


def submit_code(*, order: Order, customer, idempotency_key, code: str) -> Submission:
    """P-1 for one of ``customer``'s orders (the view already answered 401/403/
    429/400/422/404). ``code`` is cleaned and valid."""
    request_hash = _request_hash(order, code)
    problem = None
    with transaction.atomic():
        locked = Order.objects.select_for_update().get(pk=order.pk)
        now = timezone.now()  # one reading, after the lock
        locked = _expire_if_overdue(locked, now)
        existing = Payment.objects.filter(
            submitted_by=customer, idempotency_key=idempotency_key
        ).first()
        if existing is not None:
            if existing.request_hash != request_hash:
                return Submission(locked, problem="idempotency_key_reused")
            # The order in the URL, as it is now (even if the code was moved since).
            return Submission(locked)
        problem = _refusal(locked, customer)
        if problem is None and Payment.objects.filter(mpesa_code=code).exists():
            problem = "mpesa_code_used"
        if problem is None:
            late = locked.status in ENDED
            try:
                with transaction.atomic():  # savepoint: a code taken meanwhile is refused
                    payment = Payment.objects.create(
                        order=locked,
                        mpesa_code=code,
                        status=P.LATE if late else P.AWAITING_VERIFICATION,
                        late=late,
                        amount_expected_kes=locked.total_kes,
                        pochi_number_shown=StoreSettings.current().pochi_number,
                        source=Payment.Source.CUSTOMER,
                        submitted_by=customer,
                        idempotency_key=idempotency_key,
                        request_hash=request_hash,
                    )
            except IntegrityError as exc:
                if "payment_unique_key" in str(exc):  # the same key sent at once elsewhere
                    return Submission(locked, problem="idempotency_key_reused")
                if "payments_payment_mpesa_code_key" not in str(exc):
                    raise
                problem = "mpesa_code_used"
            else:
                _event(payment, PaymentEvent.Action.SUBMITTED, "", customer)
                if not late:
                    locked = orders.transition(
                        locked,
                        S.AWAITING_VERIFICATION,
                        orders.Actor("customer", customer, "api"),
                        now=now,
                    )
                gateway = get_gateway()
                transaction.on_commit(lambda: gateway.code_recorded(payment))
                return Submission(locked, created=True)
    # Outside the main transaction, so the refusal is kept (contract v0.5.0).
    _record_refusal(customer, locked, code, problem)
    return Submission(locked, problem=problem)


AT_THE_DOOR = (S.OUT_FOR_DELIVERY, S.DELIVERED)


def record_delivery_code(*, order: Order, recorded_by, code: str) -> Submission:
    """Pay on delivery (plan §3.2): the rider records the customer's code at the
    door. Its own rule, because ``payment_window_open`` is only for pay now: the
    order is out for delivery or delivered, nothing is found or waiting yet, and
    the code is unused. The order's status never changes (contract PD-1; the
    rider API is B3). Refusals are listed for staff like the customer's."""
    problem = None
    with transaction.atomic():
        locked = Order.objects.select_for_update().get(pk=order.pk)
        statuses = set(Payment.objects.filter(order=locked).values_list("status", flat=True))
        if (
            locked.payment_timing != Order.PaymentTiming.PAY_ON_DELIVERY
            or locked.status not in AT_THE_DOOR
        ):
            problem = "payment_not_expected"
        elif statuses & set(FOUND):
            problem = "order_already_paid"
        elif P.AWAITING_VERIFICATION in statuses:
            problem = "payment_pending"
        elif Payment.objects.filter(mpesa_code=code).exists():
            problem = "mpesa_code_used"
        if problem is None:
            try:
                with transaction.atomic():
                    payment = Payment.objects.create(
                        order=locked,
                        mpesa_code=code,
                        status=P.AWAITING_VERIFICATION,
                        amount_expected_kes=locked.total_kes,
                        pochi_number_shown=StoreSettings.current().pochi_number,
                        source=Payment.Source.RIDER,
                        submitted_by=recorded_by,
                    )
            except IntegrityError as exc:
                if "payments_payment_mpesa_code_key" not in str(exc):
                    raise
                problem = "mpesa_code_used"
            else:
                _event(payment, PaymentEvent.Action.SUBMITTED, "", recorded_by)
                gateway = get_gateway()
                transaction.on_commit(lambda: gateway.code_recorded(payment))
                return Submission(locked, created=True)
    _record_refusal(locked.customer, locked, code, problem)
    return Submission(locked, problem=problem)


# --- Staff decisions (payments.verify_payment, P7-6) --------------------------------


def _need(user, permission: str) -> None:
    if not (user and user.is_active and user.is_staff and user.has_perm(permission)):
        raise PaymentError("You cannot make this decision.", "permission_denied")


def _not_own(staff, order: Order, payment: Payment) -> None:
    """No one checks their own payment (SEC-B1-01); the owner (superuser) may."""
    if staff.is_superuser:
        return
    if staff.pk in (order.customer_id, payment.submitted_by_id):
        raise PaymentError("Someone else must check a payment for your own order.", "own_order")


def claimed_by_others(payment: Payment) -> bool:
    """Another customer also sent this code and was refused (SEC-B1-02): one of
    them may be using someone else's payment."""
    return (
        PaymentRefusal.objects.filter(mpesa_code=payment.mpesa_code)
        .exclude(customer_id=payment.order.customer_id)
        .exists()
    )


def _need_superuser(user) -> None:
    if not (user and user.is_active and user.is_superuser):
        raise PaymentError("Only the superuser can do this.", "permission_denied")


def _lock(payment_id: int) -> tuple[Order, Payment]:
    """Lock order then payment (lock order). The payment's order is read first
    without a lock; if a move changed it meanwhile, refuse (the caller's
    transaction rolls back and frees both locks) rather than lock a second order
    while holding the payment, which would break the lock order."""
    order_id = Payment.objects.filter(pk=payment_id).values_list("order_id", flat=True).first()
    if order_id is None:
        raise PaymentError("That payment does not exist.", "not_found")
    order = Order.objects.select_for_update().get(pk=order_id)
    payment = Payment.objects.select_for_update().get(pk=payment_id)
    if payment.order_id != order.pk:  # pragma: no cover - a move landed in between
        raise PaymentError("The payment changed meanwhile; try again.", "conflict")
    return order, payment


def _set(payment: Payment, status: str, actor, *, decided: bool, **fields) -> str:
    previous = payment.status
    payment.status = status
    payment.decided_at = timezone.now() if decided else None
    payment.decided_by = actor if decided else None
    for name, value in fields.items():
        setattr(payment, name, value)
    payment.save()
    return previous


def verify(payment_id: int, staff, *, amount_received_kes: int, name_checked: bool, note=""):
    """Found on the statement with the exact amount (D-107: code, amount and the
    sender's name; a different name means the customer was contacted first)."""
    _need(staff, "payments.verify_payment")
    if not name_checked:
        raise PaymentError(
            "Check the sender's name matches the customer (or contact the customer first).",
            "name_not_checked",
        )
    with transaction.atomic():
        order, payment = _lock(payment_id)
        if payment.status not in (P.AWAITING_VERIFICATION, P.LATE):
            raise PaymentError("This payment is not waiting for a check.", "not_waiting")
        _not_own(staff, order, payment)
        if claimed_by_others(payment) and not staff.is_superuser:
            raise PaymentError(
                "Another customer also sent this code: the owner must decide who paid.",
                "claimed_by_another_customer",
            )
        if amount_received_kes != payment.amount_expected_kes:
            raise PaymentError(
                f"The amount must be exactly KES {payment.amount_expected_kes}. For a different "
                "amount use \u201cFound, wrong amount\u201d.",
                "amount_mismatch",
            )
        ended = payment.late or order.status in ENDED
        already_paid = (
            Payment.objects.filter(order=order, status__in=FOUND).exclude(pk=payment.pk).exists()
        )
        if ended or already_paid:
            # Money for an order that cannot go ahead, or paid twice: refund due (P7-5).
            previous = _set(
                payment, P.REFUND_DUE, staff, decided=True, amount_received_kes=amount_received_kes
            )
            _event(
                payment,
                PaymentEvent.Action.REFUND_DUE,
                previous,
                staff,
                amount_received_kes=amount_received_kes,
                reason="already_paid" if already_paid else "order_ended",
                note=note[:500],
            )
            return payment
        previous = _set(
            payment, P.PAID, staff, decided=True, amount_received_kes=amount_received_kes
        )
        _event(
            payment,
            PaymentEvent.Action.VERIFIED,
            previous,
            staff,
            amount_received_kes=amount_received_kes,
            note=note[:500],
        )
        if order.status == S.AWAITING_VERIFICATION:
            orders.transition(order, S.CONFIRMED, orders.Actor("staff", staff, "admin"))
    return payment


def found_wrong_amount(payment_id: int, staff, *, amount_received_kes: int, note=""):
    """Found, but not the order total: refund due (the amount received), and an
    open order is cancelled (plan §3.3)."""
    _need(staff, "payments.verify_payment")
    with transaction.atomic():
        order, payment = _lock(payment_id)
        if payment.status not in (P.AWAITING_VERIFICATION, P.LATE):
            raise PaymentError("This payment is not waiting for a check.", "not_waiting")
        if amount_received_kes == payment.amount_expected_kes:
            raise PaymentError("That is the exact amount: mark it paid instead.", "amount_matches")
        if amount_received_kes < 1:
            raise PaymentError("Type the amount on the statement.", "amount_required")
        _not_own(staff, order, payment)
        if amount_received_kes > payment.amount_expected_kes * 10 and not staff.is_superuser:
            raise PaymentError(
                "That is more than ten times the order total: the owner must record it.",
                "amount_needs_superuser",
            )
        previous = _set(
            payment, P.REFUND_DUE, staff, decided=True, amount_received_kes=amount_received_kes
        )
        _event(
            payment,
            PaymentEvent.Action.REFUND_DUE,
            previous,
            staff,
            amount_received_kes=amount_received_kes,
            reason="wrong_amount",
            note=note[:500],
        )
        if order.status == S.AWAITING_VERIFICATION:
            orders.transition(
                order,
                S.CANCELLED,
                orders.Actor("staff", staff, "admin"),
                reason="payment_wrong_amount",
                note=note,
            )
    return payment


def rejected_codes(order: Order) -> int:
    """Tries used on this order: codes rejected while the order waited for them
    (P7-3). Late codes, codes rejected after the order ended, reopened and moved
    codes use none (contract v0.5.0)."""
    return Payment.objects.filter(order=order, used_attempt=True).count()


def reject(payment_id: int, staff, *, note=""):
    """Not found on the statement. A pay-now order gets a new hold (P7-3); the
    third rejected code cancels it in the same action (contract PD-9)."""
    _need(staff, "payments.verify_payment")
    with transaction.atomic():
        order, payment = _lock(payment_id)
        if payment.status not in (P.AWAITING_VERIFICATION, P.LATE):
            raise PaymentError("This payment is not waiting for a check.", "not_waiting")
        _not_own(staff, order, payment)
        uses_try = order.status == S.AWAITING_VERIFICATION and not payment.late
        previous = _set(
            payment,
            P.REJECTED,
            staff,
            decided=True,
            used_attempt=payment.used_attempt or uses_try,
        )
        _event(
            payment,
            PaymentEvent.Action.REJECTED,
            previous,
            staff,
            reason=NOT_FOUND,
            note=note[:500],
        )
        if order.status == S.AWAITING_VERIFICATION:
            actor = orders.Actor("staff", staff, "admin")
            if rejected_codes(order) >= MAX_PAYMENT_CODES:
                orders.transition(order, S.CANCELLED, actor, reason=NOT_FOUND, note=note)
            else:
                orders.transition(order, S.AWAITING_PAYMENT, actor, reason=NOT_FOUND, note=note)
    return payment


def reopen(payment_id: int, staff, *, note: str):
    """Staff rejected it too early (plan §3.3). It never revives an ended order:
    there it becomes late. Its try is given back."""
    _need(staff, "payments.verify_payment")
    if not note.strip():
        raise PaymentError("Say why you reopen it.", "note_required")
    with transaction.atomic():
        order, payment = _lock(payment_id)
        if payment.status != P.REJECTED:
            raise PaymentError("Only a rejected payment can be reopened.", "not_rejected")
        _not_own(staff, order, payment)
        now = timezone.now()  # one reading, after the lock
        order = _expire_if_overdue(order, now)
        waiting = Payment.objects.filter(
            order=order, status__in=(P.AWAITING_VERIFICATION, P.LATE)
        ).exclude(pk=payment.pk)
        if waiting.exists():
            raise PaymentError(
                "Another code for this order is waiting: check that one first.", "other_waiting"
            )
        if order.status in ENDED:
            # Attempts keep their value after the order ends (contract v0.5.0).
            previous = _set(payment, P.LATE, staff, decided=False, late=True)
        else:
            previous = _set(
                payment, P.AWAITING_VERIFICATION, staff, decided=False, used_attempt=False
            )
        _event(payment, PaymentEvent.Action.REOPENED, previous, staff, note=note[:500])
        if order.status == S.AWAITING_PAYMENT:
            orders.transition(
                order, S.AWAITING_VERIFICATION, orders.Actor("staff", staff, "admin"), now=now
            )
    return payment


def move(payment_id: int, superuser, *, to_order: Order, note: str):
    """The superuser moves a code typed on the wrong order (plan §3.3). Neither
    order is ever revived; the amount becomes the new order's total."""
    _need_superuser(superuser)
    if not note.strip():
        raise PaymentError("Say why you move it.", "note_required")
    with transaction.atomic():
        source_id = Payment.objects.filter(pk=payment_id).values_list("order_id", flat=True).first()
        if source_id is None:
            raise PaymentError("That payment does not exist.", "not_found")
        if source_id == to_order.pk:
            raise PaymentError("The code is already on that order.", "same_order")
        # Two orders: lock both in id order (no deadlock), then the payment.
        locked = {
            o.pk: o
            for o in Order.objects.select_for_update()
            .filter(pk__in=[source_id, to_order.pk])
            .order_by("pk")
        }
        payment = Payment.objects.select_for_update().get(pk=payment_id)
        if payment.order_id != source_id:  # pragma: no cover - moved meanwhile
            raise PaymentError("The payment changed meanwhile; try again.", "conflict")
        source, target = locked[source_id], locked[to_order.pk]
        if payment.status not in (P.AWAITING_VERIFICATION, P.LATE, P.REJECTED):
            raise PaymentError("A paid or refunded code cannot be moved.", "not_movable")
        if target.customer_id != source.customer_id:
            # A customer can send a code only on their own orders (SEC-B1-06).
            raise PaymentError("Codes move only between one customer's orders.", "other_customer")
        if target.payment_timing != Order.PaymentTiming.PAY_NOW:
            raise PaymentError("Codes can be moved only to a pay-now order.", "not_pay_now")
        now = timezone.now()  # one reading, after the locks
        target = _expire_if_overdue(target, now)
        if Payment.objects.filter(
            order=target, status__in=(P.AWAITING_VERIFICATION, P.LATE, *FOUND)
        ).exists():
            raise PaymentError("That order already has a code waiting or found.", "target_has_code")
        actor = orders.Actor("staff", superuser, "admin")
        was = payment.status
        late = target.status in ENDED
        payment.order = target
        payment.amount_expected_kes = target.total_kes
        payment.amount_received_kes = None
        previous = _set(
            payment,
            P.LATE if late else P.AWAITING_VERIFICATION,
            superuser,
            decided=False,
            late=late,
            used_attempt=False,  # A gets its try back; B has used none
        )
        _event(
            payment,
            PaymentEvent.Action.MOVED_IN,
            previous,
            superuser,
            other_order=source,
            note=note[:500],
        )
        PaymentEvent.objects.create(
            payment=payment,
            order=source,
            other_order=target,
            action=PaymentEvent.Action.MOVED_OUT,
            from_status=was,
            to_status=payment.status,
            actor=superuser,
            note=note[:500],
        )
        if was == P.AWAITING_VERIFICATION and source.status == S.AWAITING_VERIFICATION:
            orders.transition(source, S.AWAITING_PAYMENT, actor, reason="code_moved", note=note)
        if target.status == S.AWAITING_PAYMENT:
            orders.transition(target, S.AWAITING_VERIFICATION, actor, now=now)
    return payment


def close_refund(
    payment_id: int,
    superuser,
    *,
    payer_phone: str,
    name_checked: bool,
    note: str,
    statement_checked: bool = False,
):
    """The owner sent the money back by phone (P7-5). D-107: the payer's number
    was confirmed with the customer and its M-Pesa name matches the payment. The
    owner also found the amount on the statement himself (SEC-B1-01)."""
    _need_superuser(superuser)
    if not statement_checked:
        raise PaymentError(
            "Find the amount received for this code on the business statement yourself first.",
            "statement_not_checked",
        )
    if not name_checked:
        raise PaymentError(
            "Confirm the M-Pesa name for that number matches the payment.", "name_not_checked"
        )
    payer_phone = "".join(payer_phone.split())
    if not (
        len(payer_phone) == 10 and payer_phone.isdigit() and payer_phone.startswith(("07", "01"))
    ):
        raise PaymentError("Type the number the customer confirmed (10 digits).", "phone_invalid")
    with transaction.atomic():
        _order, payment = _lock(payment_id)
        if payment.status != P.REFUND_DUE:
            raise PaymentError("This payment has no refund due.", "no_refund_due")
        previous = _set(payment, P.REFUNDED, superuser, decided=True, payer_phone=payer_phone)
        _event(payment, PaymentEvent.Action.REFUNDED, previous, superuser, note=note[:500])
    return payment


def order_cancelled(order: Order, actor_user) -> None:
    """Called by ``transition()`` under the order lock when an order is cancelled
    (plan §3.3): a paid code becomes refund due; a code being checked stays on
    the list (refund due if staff find it)."""
    for payment in Payment.objects.select_for_update().filter(order=order).order_by("pk"):
        if payment.status == P.PAID:
            # decided_by stays who checked it; the refund is the cancel's result.
            previous = payment.status
            payment.status, payment.decided_at = P.REFUND_DUE, timezone.now()
            payment.save(update_fields=["status", "decided_at", "updated_at"])
            _event(
                payment,
                PaymentEvent.Action.REFUND_DUE,
                previous,
                actor_user,
                reason="order_cancelled",
            )
        elif payment.status == P.AWAITING_VERIFICATION:
            _event(payment, PaymentEvent.Action.ORDER_CANCELLED, payment.status, actor_user)

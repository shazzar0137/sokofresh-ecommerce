"""B1 M3: staff decisions, every row of plan §3.3 and contract v0.5.0's table.

Stock is held once and released once; history records every decision; only
the right people may decide (P7-6, D-107)."""

from datetime import timedelta

import pytest
from django.contrib.auth.models import Permission
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import ProductFactory
from apps.inventory import services as stock
from apps.inventory.models import StockLevel
from apps.orders import services as orders
from apps.orders.models import Order, OrderReservation
from apps.orders.tests.factories import make_order
from apps.payments import services
from apps.payments.models import Payment, PaymentEvent
from apps.payments.services import PaymentError

from .factories import fake_code, make_payment, pay_now_order

pytestmark = pytest.mark.django_db

S = Order.Status
P = Payment.Status


def _checker(**extra):
    user = UserFactory(is_staff=True, **extra)
    user.user_permissions.add(Permission.objects.get(codename="verify_payment"))
    return type(user).objects.get(pk=user.pk)  # fresh permission cache


def _superuser():
    return UserFactory(is_staff=True, is_superuser=True)


def _held_order(customer=None, quantity=2, **overrides):
    """A pay-now order holding ``quantity`` units of a product with 10 in stock."""
    product = ProductFactory()
    StockLevel.objects.filter(product=product).update(quantity_available=10)
    order = pay_now_order(customer, **overrides)
    levels = stock.lock_levels([product.pk])
    reservation = OrderReservation.objects.create(order=order, product=product, quantity=quantity)
    stock.take_for_reservation(reservation, levels[product.pk])
    return order, product


def _available(product) -> int:
    return StockLevel.objects.get(product=product).quantity_available


def _sent(order):
    """The customer sends a code (the M2 service)."""
    import uuid

    result = services.submit_code(
        order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
    )
    assert result.created, result.problem
    return Payment.objects.filter(order=order).latest("id")


# --- Found, exact amount -----------------------------------------------------------


def test_found_with_the_exact_amount_confirms_the_order_and_keeps_the_stock():
    order, product = _held_order()
    payment = _sent(order)
    services.verify(payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True)
    payment.refresh_from_db()
    order.refresh_from_db()
    assert (payment.status, order.status) == (P.PAID, S.CONFIRMED)
    assert payment.amount_received_kes == order.total_kes and payment.decided_by is not None
    assert _available(product) == 8  # still held
    assert [e.action for e in payment.events.all()] == ["submitted", "verified"]


@pytest.mark.parametrize("delta", [-1, 1])
def test_one_shilling_under_or_over_cannot_be_marked_paid(delta):
    order, _ = _held_order()
    payment = _sent(order)
    with pytest.raises(PaymentError) as caught:
        services.verify(
            payment.pk, _checker(), amount_received_kes=order.total_kes + delta, name_checked=True
        )
    assert caught.value.code == "amount_mismatch"
    payment.refresh_from_db()
    assert payment.status == P.AWAITING_VERIFICATION


def test_staff_must_check_the_senders_name_d107():
    order, _ = _held_order()
    payment = _sent(order)
    with pytest.raises(PaymentError) as caught:
        services.verify(
            payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=False
        )
    assert caught.value.code == "name_not_checked"


# --- Not found -----------------------------------------------------------------------


def test_not_found_gives_a_new_hold_and_keeps_the_stock():
    order, product = _held_order()
    payment = _sent(order)
    before = timezone.now()
    services.reject(payment.pk, _checker())
    order.refresh_from_db()
    assert order.status == S.AWAITING_PAYMENT
    assert order.reserved_until >= before + timedelta(minutes=29)  # payment_hold_minutes
    assert _available(product) == 8
    assert order.events.filter(to_status=S.AWAITING_PAYMENT, reason="payment_not_found").exists()


def test_the_third_rejection_cancels_and_releases_stock_once():
    order, product = _held_order()
    checker = _checker()
    for _ in range(3):
        services.reject(_sent(order).pk, checker)
    order.refresh_from_db()
    assert order.status == S.CANCELLED
    assert _available(product) == 10  # released
    assert order.events.filter(to_status=S.CANCELLED, reason="payment_not_found").count() == 1
    assert Payment.objects.filter(order=order, status=P.REJECTED).count() == 3


# --- Found, wrong amount -------------------------------------------------------------


def test_found_with_the_wrong_amount_is_a_refund_due_and_cancels():
    order, product = _held_order()
    payment = _sent(order)
    services.found_wrong_amount(payment.pk, _checker(), amount_received_kes=order.total_kes - 50)
    payment.refresh_from_db()
    order.refresh_from_db()
    assert (payment.status, payment.amount_received_kes) == (P.REFUND_DUE, order.total_kes - 50)
    assert order.status == S.CANCELLED
    assert _available(product) == 10


# --- Late codes ----------------------------------------------------------------------


def test_a_late_code_found_is_a_refund_due_and_never_revives_the_order():
    order, product = _held_order(status=S.EXPIRED)
    payment = make_payment(order, status=P.LATE, late=True)
    services.verify(payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True)
    payment.refresh_from_db()
    order.refresh_from_db()
    assert (payment.status, order.status) == (P.REFUND_DUE, S.EXPIRED)


def test_a_late_code_not_found_is_rejected_and_uses_no_try():
    order, _ = _held_order(status=S.EXPIRED)
    payment = make_payment(order, status=P.LATE, late=True)
    services.reject(payment.pk, _checker())
    payment.refresh_from_db()
    assert payment.status == P.REJECTED
    assert services.rejected_codes(order) == 0


# --- Cancelled while checking, cancelled after paid -----------------------------------


def test_cancelled_while_checking_keeps_the_code_on_the_list():
    order, product = _held_order()
    payment = _sent(order)
    staff = UserFactory(is_staff=True)
    orders.transition(order, S.CANCELLED, orders.Actor("staff", staff, "admin"), reason="other")
    payment.refresh_from_db()
    assert payment.status == P.AWAITING_VERIFICATION
    assert payment.events.filter(action=PaymentEvent.Action.ORDER_CANCELLED).exists()
    assert _available(product) == 10
    services.verify(payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True)
    payment.refresh_from_db()
    assert payment.status == P.REFUND_DUE  # found, but the order is gone


def test_cancelled_after_paid_is_a_refund_due():
    order, product = _held_order()
    payment = _sent(order)
    services.verify(payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True)
    staff = UserFactory(is_staff=True)
    orders.transition(order, S.CANCELLED, orders.Actor("staff", staff, "admin"), reason="other")
    payment.refresh_from_db()
    assert payment.status == P.REFUND_DUE
    assert _available(product) == 10


# --- Pay on delivery -------------------------------------------------------------------


@pytest.mark.parametrize(("decision", "expected"), [("verify", P.PAID), ("reject", P.REJECTED)])
def test_a_delivery_code_is_decided_and_the_order_stays_delivered(decision, expected):
    order = make_order(UserFactory(), status=S.DELIVERED)
    services.record_delivery_code(order=order, recorded_by=UserFactory(), code=fake_code())
    payment = Payment.objects.get(order=order)
    if decision == "verify":
        services.verify(
            payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True
        )
    else:
        services.reject(payment.pk, _checker())
    payment.refresh_from_db()
    order.refresh_from_db()
    assert (payment.status, order.status) == (expected, S.DELIVERED)


# --- Mistakes with codes ----------------------------------------------------------------


def test_reopening_a_code_rejected_too_early_gives_its_try_back():
    order, _ = _held_order()
    payment = _sent(order)
    checker = _checker()
    services.reject(payment.pk, checker)
    services.reopen(payment.pk, checker, note="Found it on the second statement page")
    payment.refresh_from_db()
    order.refresh_from_db()
    assert (payment.status, payment.decided_at, order.status) == (
        P.AWAITING_VERIFICATION,
        None,
        S.AWAITING_VERIFICATION,
    )
    assert services.rejected_codes(order) == 0
    assert [e.action for e in payment.events.all()] == ["submitted", "rejected", "reopened"]


def test_reopening_never_revives_an_ended_order():
    order, _ = _held_order()
    checker = _checker()
    for _ in range(3):
        last = _sent(order)
        services.reject(last.pk, checker)
    services.reopen(last.pk, checker, note="Rejected too early")
    last.refresh_from_db()
    order.refresh_from_db()
    assert (last.status, last.late, order.status) == (P.LATE, True, S.CANCELLED)


def test_reopening_needs_a_reason_and_a_rejected_code():
    order, _ = _held_order()
    payment = _sent(order)
    with pytest.raises(PaymentError):
        services.reopen(payment.pk, _checker(), note="x")  # not rejected
    services.reject(payment.pk, _checker())
    with pytest.raises(PaymentError):
        services.reopen(payment.pk, _checker(), note="   ")


def test_the_superuser_moves_a_code_to_the_right_order():
    wrong, _ = _held_order()
    right, _ = _held_order(customer=wrong.customer)
    payment = _sent(wrong)
    services.move(
        payment.pk, _superuser(), to_order=right, note="Customer typed it on the wrong order"
    )
    payment.refresh_from_db()
    wrong.refresh_from_db()
    right.refresh_from_db()
    assert payment.order == right and payment.amount_expected_kes == right.total_kes
    assert (wrong.status, right.status) == (S.AWAITING_PAYMENT, S.AWAITING_VERIFICATION)
    assert {e.action for e in PaymentEvent.objects.filter(payment=payment)} >= {
        "moved_out",
        "moved_in",
    }


def test_a_code_moved_to_an_ended_order_is_late_and_never_revives_it():
    wrong, _ = _held_order()
    ended, _ = _held_order(customer=wrong.customer, status=S.EXPIRED)
    payment = _sent(wrong)
    services.move(payment.pk, _superuser(), to_order=ended, note="It was for the expired order")
    payment.refresh_from_db()
    ended.refresh_from_db()
    assert (payment.status, payment.late, ended.status) == (P.LATE, True, S.EXPIRED)


def test_only_the_superuser_moves_codes_and_records_refunds():
    order, _ = _held_order()
    payment = _sent(order)
    other, _ = _held_order(customer=order.customer)
    with pytest.raises(PaymentError) as caught:
        services.move(payment.pk, _checker(), to_order=other, note="x")
    assert caught.value.code == "permission_denied"
    with pytest.raises(PaymentError):
        services.close_refund(
            payment.pk, _checker(), payer_phone="0799000001", name_checked=True, note="x"
        )


def test_a_paid_code_cannot_be_moved():
    order, _ = _held_order()
    payment = _sent(order)
    services.verify(payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True)
    other, _ = _held_order(customer=order.customer)
    with pytest.raises(PaymentError) as caught:
        services.move(payment.pk, _superuser(), to_order=other, note="x")
    assert caught.value.code == "not_movable"


# --- Refund sent (superuser, D-107) -----------------------------------------------------


def test_recording_a_refund_needs_the_confirmed_number_and_the_name_check():
    order, _ = _held_order()
    payment = _sent(order)
    services.found_wrong_amount(payment.pk, _checker(), amount_received_kes=100)
    superuser = _superuser()
    with pytest.raises(PaymentError) as caught:
        services.close_refund(
            payment.pk,
            superuser,
            payer_phone="0799000001",
            name_checked=False,
            statement_checked=True,
            note="Sent",
        )
    assert caught.value.code == "name_not_checked"
    with pytest.raises(PaymentError) as caught:
        services.close_refund(
            payment.pk,
            superuser,
            payer_phone="12345",
            name_checked=True,
            statement_checked=True,
            note="Sent",
        )
    assert caught.value.code == "phone_invalid"
    services.close_refund(
        payment.pk,
        superuser,
        payer_phone="0799 000 001",
        name_checked=True,
        statement_checked=True,
        note="Sent by phone",
    )
    payment.refresh_from_db()
    assert (payment.status, payment.payer_phone) == (P.REFUNDED, "0799000001")
    # The number lives only on the payment, never in its history (plan §8).
    assert "0799000001" not in str(list(payment.events.values()))


# --- Who may decide ----------------------------------------------------------------------


def test_staff_without_the_permission_cannot_decide():
    order, _ = _held_order()
    payment = _sent(order)
    staff = UserFactory(is_staff=True)
    for call in (
        lambda: services.verify(
            payment.pk, staff, amount_received_kes=order.total_kes, name_checked=True
        ),
        lambda: services.reject(payment.pk, staff),
        lambda: services.found_wrong_amount(payment.pk, staff, amount_received_kes=1),
    ):
        with pytest.raises(PaymentError) as caught:
            call()
        assert caught.value.code == "permission_denied"
    customer = order.customer
    with pytest.raises(PaymentError):
        services.verify(
            payment.pk, customer, amount_received_kes=order.total_kes, name_checked=True
        )


def test_a_decision_on_a_payment_that_is_not_waiting_is_refused():
    order, _ = _held_order()
    payment = _sent(order)
    checker = _checker()
    services.reject(payment.pk, checker)
    with pytest.raises(PaymentError) as caught:
        services.verify(payment.pk, checker, amount_received_kes=order.total_kes, name_checked=True)
    assert caught.value.code == "not_waiting"

"""B1 M1: payment records and database rules (plan §5, §6; contract v0.5.0).

The database itself refuses what must never happen, so a bug in a service or
admin action cannot store it."""

import pytest
from django.db import DataError, IntegrityError, connection, transaction
from django.db.models import Q
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.orders.models import Order, OrderStatusEvent
from apps.orders.tests.factories import make_order
from apps.payments.models import Payment, PaymentEvent, PaymentRefusal

from .factories import fake_code, make_payment, pay_now_order

pytestmark = pytest.mark.django_db


def _refused(callable_):
    # A rule (IntegrityError) or a column size (DataError): either way refused.
    with pytest.raises((IntegrityError, DataError)), transaction.atomic():
        callable_()


# --- Order status: awaiting_verification (21 letters) -------------------------------


def test_order_status_fields_fit_awaiting_verification():
    assert len("awaiting_verification") == 21
    assert Order._meta.get_field("status").max_length >= 21
    assert OrderStatusEvent._meta.get_field("from_status").max_length >= 21
    assert OrderStatusEvent._meta.get_field("to_status").max_length >= 21


def test_the_database_accepts_awaiting_verification_on_a_pay_now_order():
    order = pay_now_order()
    Order.objects.filter(pk=order.pk).update(status=Order.Status.AWAITING_VERIFICATION)
    OrderStatusEvent.objects.create(
        order=order,
        from_status="awaiting_payment",
        to_status="awaiting_verification",
        actor_kind="customer",
        actor=order.customer,
        source="api",
    )
    order.refresh_from_db()
    assert order.status == "awaiting_verification"


def test_only_pay_now_orders_can_wait_for_verification():
    order = make_order(UserFactory())  # pay on delivery, confirmed
    _refused(lambda: Order.objects.filter(pk=order.pk).update(status="awaiting_verification"))


# --- Payment: code, amount, one paid, statuses --------------------------------------


def test_a_code_is_unique_across_all_payments_rejected_ones_included():
    first = make_payment(pay_now_order(), status=Payment.Status.REJECTED, decided_at=timezone.now())
    _refused(lambda: make_payment(pay_now_order(), mpesa_code=first.mpesa_code))


@pytest.mark.parametrize(
    "code", ["test1234ab", "TEST 1234A", "TEST1234A", "TEST1234ABC", "TÉST1234AB"]
)
def test_the_database_stores_only_cleaned_codes(code):
    _refused(lambda: make_payment(pay_now_order(), mpesa_code=code))


def test_paid_needs_the_amount_received_to_equal_the_amount_expected():
    order = pay_now_order()
    for wrong in (None, order.total_kes - 1, order.total_kes + 1):
        _refused(
            lambda wrong=wrong: make_payment(
                order,
                status=Payment.Status.PAID,
                amount_received_kes=wrong,
                decided_at=timezone.now(),
            )
        )
    make_payment(
        order,
        status=Payment.Status.PAID,
        amount_received_kes=order.total_kes,
        decided_at=timezone.now(),
    )


def test_at_most_one_paid_payment_per_order():
    order = pay_now_order()
    paid = {
        "status": Payment.Status.PAID,
        "amount_received_kes": order.total_kes,
        "decided_at": timezone.now(),
    }
    make_payment(order, **paid)
    _refused(lambda: make_payment(order, **paid))


def test_one_code_and_one_late_code_waiting_per_order_at_a_time():
    order = pay_now_order()
    make_payment(order)
    _refused(lambda: make_payment(order))
    make_payment(order, status=Payment.Status.LATE, late=True)
    _refused(lambda: make_payment(order, status=Payment.Status.LATE, late=True))


def test_a_decision_time_exactly_when_staff_have_decided():
    order = pay_now_order()
    _refused(lambda: make_payment(order, decided_at=timezone.now()))
    _refused(lambda: make_payment(order, status=Payment.Status.REJECTED))


def test_the_amount_expected_is_never_negative_and_the_status_is_known():
    order = pay_now_order()
    _refused(lambda: make_payment(order, status="pending"))
    _refused(lambda: make_payment(order, source="someone"))


def test_the_amount_expected_cannot_be_edited_after_it_is_stored():
    payment = make_payment(pay_now_order())
    _refused(
        lambda: Payment.objects.filter(pk=payment.pk).update(
            amount_expected_kes=payment.amount_expected_kes + 1
        )
    )
    _refused(lambda: Payment.objects.filter(pk=payment.pk).update(mpesa_code=fake_code()))


def test_a_payment_is_never_deleted():
    payment = make_payment(pay_now_order())
    _refused(lambda: Payment.objects.filter(pk=payment.pk).delete())


# --- History: append-only, no payer phone -------------------------------------------


def test_payment_history_cannot_be_edited_or_deleted():
    payment = make_payment(pay_now_order())
    event = PaymentEvent.objects.create(
        payment=payment,
        order=payment.order,
        action=PaymentEvent.Action.SUBMITTED,
        from_status="",
        to_status=payment.status,
        actor=payment.submitted_by,
    )
    _refused(lambda: PaymentEvent.objects.filter(pk=event.pk).update(note="changed"))
    _refused(lambda: PaymentEvent.objects.filter(pk=event.pk).delete())


def test_the_payer_phone_is_kept_out_of_the_history():
    """Plan §8: the payer phone is removed at account deletion, so it must not
    sit in an append-only table."""
    assert "payer_phone" in {f.name for f in Payment._meta.get_fields()}
    for model in (PaymentEvent, PaymentRefusal):
        names = {f.name for f in model._meta.get_fields()}
        assert not {n for n in names if "phone" in n}, model


def test_the_payer_phone_can_be_removed_later():
    payment = make_payment(pay_now_order(), payer_phone="0799000001")
    Payment.objects.filter(pk=payment.pk).update(payer_phone="")
    payment.refresh_from_db()
    assert payment.payer_phone == ""


# --- Refusal list -------------------------------------------------------------------


def test_a_refusal_is_listed_once_per_customer_order_and_code():
    order = pay_now_order()
    values = {"customer": order.customer, "order": order, "mpesa_code": fake_code()}
    PaymentRefusal.objects.create(**values, reason="mpesa_code_used")
    _refused(lambda: PaymentRefusal.objects.create(**values, reason="payment_pending"))


def test_tables_are_on_postgresql_with_the_triggers_in_place():
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT tgname FROM pg_trigger WHERE tgrelid IN "
            "('payments_payment'::regclass, 'payments_paymentevent'::regclass) "
            "AND NOT tgisinternal ORDER BY tgname"
        )
        names = [row[0] for row in cursor.fetchall()]
    assert names == [
        "payments_payment_fixed_fields",
        "payments_payment_no_delete",
        "payments_paymentevent_append_only",
    ]
    assert Payment.objects.filter(Q(pk__isnull=True)).count() == 0


def test_the_expected_amount_is_always_the_orders_total():
    order = pay_now_order()
    _refused(lambda: make_payment(order, amount_expected_kes=order.total_kes + 1))
    _refused(lambda: make_payment(order, amount_expected_kes=order.total_kes - 1))


def test_a_move_changes_the_order_and_its_amount_together_or_not_at_all():
    """Only the superuser's "move a code" changes payment.order (plan §3.3); the
    expected amount must become the new order's total in the same update."""
    payment = make_payment(pay_now_order())
    other = pay_now_order(total_kes=900, subtotal_kes=800, delivery_fee_kes=100)
    _refused(lambda: Payment.objects.filter(pk=payment.pk).update(order=other))
    Payment.objects.filter(pk=payment.pk).update(order=other, amount_expected_kes=900)
    payment.refresh_from_db()
    assert (payment.order_id, payment.amount_expected_kes) == (other.pk, 900)

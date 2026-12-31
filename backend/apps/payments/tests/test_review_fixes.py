"""B1 review round: findings from the independent reviewers, each pinned by a
test that failed before its fix (money/order/stock review H1, M1, M2, L3, L4)."""

import uuid
from unittest import mock

import pytest
from django.conf import settings
from django.db import IntegrityError
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.orders import reads
from apps.orders import services as orders
from apps.orders.models import Order
from apps.payments import services
from apps.payments.models import Payment, PaymentEvent, PaymentRefusal
from apps.payments.services import PaymentError
from apps.store.models import StoreSettings

from .factories import fake_code, pay_now_order
from .test_decisions import _checker, _held_order, _sent, _superuser

pytestmark = pytest.mark.django_db

S = Order.Status
P = Payment.Status


def _attempts_left(order) -> int:
    order = Order.objects.get(pk=order.pk)
    return reads._payment_fields(order)["payment_attempts_left"]


def _send(client, order, code, key):
    return client.post(
        f"/api/v1/orders/{order.reference}/payments",
        {"mpesa_code": code},
        content_type="application/json",
        HTTP_IDEMPOTENCY_KEY=str(key),
    )


# --- H1: a reopened code found on an order that is already paid ---------------------


def test_a_reopened_code_found_on_a_paid_order_is_a_refund_due():
    order, _ = _held_order()
    checker = _checker()
    first = _sent(order)
    services.reject(first.pk, checker)  # rejected too early
    second = _sent(order)
    services.verify(second.pk, checker, amount_received_kes=order.total_kes, name_checked=True)
    services.reopen(first.pk, checker, note="It was on the statement after all")
    services.verify(first.pk, checker, amount_received_kes=order.total_kes, name_checked=True)
    first.refresh_from_db()
    order.refresh_from_db()
    assert (first.status, order.status) == (P.REFUND_DUE, S.CONFIRMED)
    assert first.events.order_by("id").last().reason == "already_paid"
    assert Payment.objects.filter(order=order, status=P.PAID).count() == 1


# --- M1 / L3: attempts keep their value after the order ends -------------------------


def test_reopening_on_an_ended_order_leaves_the_attempts_unchanged():
    order, _ = _held_order()
    checker = _checker()
    for _ in range(3):
        last = _sent(order)
        services.reject(last.pk, checker)
    assert _attempts_left(order) == 0
    services.reopen(last.pk, checker, note="Rejected too early")
    assert _attempts_left(order) == 0
    services.reject(last.pk, checker)
    assert _attempts_left(order) == 0


def test_a_reopened_code_does_not_use_a_late_slot():
    order, _ = _held_order()
    checker = _checker()
    for _ in range(3):
        last = _sent(order)
        services.reject(last.pk, checker)
    services.reopen(last.pk, checker, note="Rejected too early")
    services.reject(last.pk, checker)
    for _ in range(3):  # the customer still has all three late codes
        late = services.submit_code(
            order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
        )
        assert late.created, late.problem
        services.reject(Payment.objects.filter(order=order).latest("id").pk, checker)


def test_a_code_rejected_after_the_order_was_cancelled_uses_no_attempt():
    order, _ = _held_order()
    checker = _checker()
    for _ in range(2):
        services.reject(_sent(order).pk, checker)
    checking = _sent(order)
    orders.transition(
        Order.objects.get(pk=order.pk),
        S.CANCELLED,
        orders.Actor("staff", checker, "admin"),
        reason="customer_request",
    )
    services.reject(checking.pk, checker)
    assert _attempts_left(order) == 1


def test_moving_a_rejected_code_gives_the_attempt_back_and_costs_the_target_none():
    wrong, _ = _held_order()
    right, _ = _held_order(customer=wrong.customer)
    checker = _checker()
    payment = _sent(wrong)
    services.reject(payment.pk, checker)
    assert _attempts_left(wrong) == 2
    services.move(payment.pk, _superuser(), to_order=right, note="Typed on the wrong order")
    services.reject(Payment.objects.get(pk=payment.pk).pk, checker)
    assert (_attempts_left(wrong), _attempts_left(right)) == (3, 2)


# --- M2: an identical retry after a move answers for the order in the URL ------------


def test_an_identical_retry_after_a_move_answers_for_the_order_in_the_url():
    customer = UserFactory()
    client = Client()
    client.force_login(customer)
    mine = pay_now_order(customer)
    my_other_order = pay_now_order(customer)
    key, code = uuid.uuid4(), fake_code()
    assert _send(client, mine, code, key).status_code == 201
    payment = Payment.objects.get(mpesa_code=code)
    services.move(payment.pk, _superuser(), to_order=my_other_order, note="Wrong order")
    again = _send(client, mine, code, key)
    assert again.status_code == 200
    assert again.json()["reference"] == mine.reference
    assert Payment.objects.count() == 1


# --- L4: the same key sent at once for two orders -----------------------------------


def test_a_key_taken_meanwhile_is_answered_as_reused_not_500():
    order = pay_now_order()
    clash = IntegrityError('duplicate key value violates unique constraint "payment_unique_key"')
    with mock.patch.object(Payment.objects, "create", side_effect=clash):
        result = services.submit_code(
            order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
        )
    assert result.problem == "idempotency_key_reused"
    assert not PaymentEvent.objects.exists()


# --- Security review (SEC-B1-01, 02, 06, 07, 08) -------------------------------------


def test_a_checker_cannot_decide_on_their_own_order():
    checker = _checker()
    order, _ = _held_order(customer=checker)
    payment = _sent(order)
    for decide in (
        lambda: services.verify(
            payment.pk, checker, amount_received_kes=order.total_kes, name_checked=True
        ),
        lambda: services.found_wrong_amount(payment.pk, checker, amount_received_kes=5),
        lambda: services.reject(payment.pk, checker),
    ):
        with pytest.raises(PaymentError) as refused:
            decide()
        assert refused.value.code == "own_order"
    assert Payment.objects.get(pk=payment.pk).status == P.AWAITING_VERIFICATION


def test_a_wrong_amount_far_above_the_total_needs_the_superuser():
    order, _ = _held_order()
    payment = _sent(order)
    with pytest.raises(PaymentError) as refused:
        services.found_wrong_amount(
            payment.pk, _checker(), amount_received_kes=order.total_kes * 10 + 1
        )
    assert refused.value.code == "amount_needs_superuser"
    services.found_wrong_amount(
        payment.pk, _superuser(), amount_received_kes=order.total_kes * 10 + 1
    )
    assert Payment.objects.get(pk=payment.pk).status == P.REFUND_DUE


def test_a_refund_is_recorded_only_after_the_owner_found_the_money_himself():
    order, _ = _held_order()
    payment = _sent(order)
    services.found_wrong_amount(payment.pk, _checker(), amount_received_kes=order.total_kes + 50)
    owner = _superuser()
    with pytest.raises(PaymentError) as refused:
        services.close_refund(
            payment.pk,
            owner,
            payer_phone="0799000003",
            name_checked=True,
            statement_checked=False,
            note="Sent back",
        )
    assert refused.value.code == "statement_not_checked"
    services.close_refund(
        payment.pk,
        owner,
        payer_phone="0799000003",
        name_checked=True,
        statement_checked=True,
        note="Sent back",
    )
    assert Payment.objects.get(pk=payment.pk).status == P.REFUNDED


def test_a_code_another_customer_also_claimed_is_marked_paid_only_by_the_superuser():
    order, _ = _held_order()
    payment = _sent(order)
    victim = pay_now_order()
    refused = services.submit_code(
        order=victim,
        customer=victim.customer,
        idempotency_key=uuid.uuid4(),
        code=payment.mpesa_code,
    )
    assert refused.problem == "mpesa_code_used"
    assert services.claimed_by_others(payment)
    with pytest.raises(PaymentError) as stopped:
        services.verify(
            payment.pk, _checker(), amount_received_kes=order.total_kes, name_checked=True
        )
    assert stopped.value.code == "claimed_by_another_customer"
    services.verify(
        payment.pk, _superuser(), amount_received_kes=order.total_kes, name_checked=True
    )
    assert Payment.objects.get(pk=payment.pk).status == P.PAID


def test_a_code_moves_only_between_one_customers_orders():
    wrong, _ = _held_order()
    payment = _sent(wrong)
    with pytest.raises(PaymentError) as refused:
        services.move(payment.pk, _superuser(), to_order=pay_now_order(), note="Typo")
    assert refused.value.code == "other_customer"
    assert Payment.objects.get(pk=payment.pk).order_id == wrong.pk


def test_changing_only_the_pochi_name_also_warns_staff():
    store = StoreSettings.load()
    store.pochi_number, store.pochi_name = "0799000001", "SokoFresh Demo"
    store.save()
    first = StoreSettings.load().pochi_changed_at
    store = StoreSettings.load()
    store.pochi_name = "Someone Else"
    store.save()
    assert StoreSettings.load().pochi_changed_at > first


def test_an_admin_role_post_cannot_change_the_pochi_number(admin_login, admin_role_user):
    store = StoreSettings.load()
    store.pochi_number, store.pochi_name = "0799000001", "SokoFresh Demo"
    store.save()
    client = admin_login(admin_role_user)
    url = f"/{settings.ADMIN_URL}store/storesettings/{store.pk}/change/"
    form = client.get(url).context["adminform"].form
    data = {k: ("" if v is None else v) for k, v in form.initial.items() if k in form.fields}
    data.update(pochi_number="0799000002", pochi_name="Someone Else")
    client.post(url, data)
    store = StoreSettings.load()
    assert (store.pochi_number, store.pochi_name) == ("0799000001", "SokoFresh Demo")


def test_codes_stay_out_of_the_admin_change_log():
    payment = _sent(_held_order()[0])
    refusal = services.submit_code(
        order=pay_now_order(),
        customer=UserFactory(),
        idempotency_key=uuid.uuid4(),
        code=payment.mpesa_code,
    )
    assert refusal.problem
    for obj in (payment, payment.events.first(), PaymentRefusal.objects.get()):
        assert payment.mpesa_code not in str(obj)


# --- Race review M1: one clock reading per request ----------------------------------


def test_a_code_sent_as_the_hold_ends_is_kept_never_lost():
    """The hold ends between the expiry check and the status change: the code is
    still recorded (waiting, or late), never a 500 that loses it."""
    import time
    from datetime import timedelta

    from django.utils import timezone

    order = pay_now_order(reserved_until=timezone.now() + timedelta(milliseconds=300))
    real_refusal = services._refusal

    def slow_refusal(*args, **kwargs):
        time.sleep(0.5)  # the hold ends here
        return real_refusal(*args, **kwargs)

    with mock.patch.object(services, "_refusal", side_effect=slow_refusal):
        result = services.submit_code(
            order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
        )
    assert result.created, result.problem
    assert Payment.objects.filter(order=order).count() == 1

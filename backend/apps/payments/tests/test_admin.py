"""B1 M3: the staff payment queue in Django admin (plan §5; P7-6; D-107)."""

import uuid
from datetime import timedelta

import pytest
from django.conf import settings
from django.contrib.admin.helpers import ACTION_CHECKBOX_NAME
from django.contrib.auth.models import Group
from django.utils import timezone

from apps.orders.models import Order
from apps.payments import services
from apps.payments.models import Payment, PaymentRefusal
from apps.store.models import StoreSettings
from apps.store.permissions import PAYMENT_CHECKER_GROUP

from .factories import fake_code, make_payment, pay_now_order

pytestmark = pytest.mark.django_db

ADMIN = "/" + settings.ADMIN_URL
QUEUE = f"{ADMIN}payments/payment/"


@pytest.fixture
def checker(staff_user):
    staff_user.groups.add(Group.objects.get(name=PAYMENT_CHECKER_GROUP))
    return staff_user


def _sent(order=None):
    order = order or pay_now_order()
    result = services.submit_code(
        order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
    )
    assert result.created
    return Payment.objects.filter(order=order).latest("id")


def _act(client, action, payment, **data):
    return client.post(
        QUEUE,
        {"action": action, ACTION_CHECKBOX_NAME: [payment.pk], "confirm": "yes", **data},
        follow=True,
    )


def test_the_queue_lists_payments_oldest_first_with_an_alert_after_30_minutes(admin_login, checker):
    """The sent time is fixed by the database, so the clock moves instead."""
    from unittest import mock

    old = _sent()
    new = _sent()
    client = admin_login(checker)
    later = timezone.now() + timedelta(minutes=45)
    with mock.patch("apps.payments.admin.timezone.now", return_value=later):
        response = client.get(QUEUE + "?queue=waiting")
    assert response.status_code == 200
    rows = list(response.context["cl"].result_list)
    assert rows == [old, new]
    assert "⚠ 45 min" in response.content.decode()


def test_a_checker_marks_a_payment_paid_with_the_d107_checks(admin_login, checker):
    payment = _sent()
    client = admin_login(checker)
    # Not ticked: refused, nothing changes.
    response = _act(client, "mark_paid", payment, amount_received_kes=payment.amount_expected_kes)
    assert "Not done" in response.content.decode()
    payment.refresh_from_db()
    assert payment.status == "awaiting_verification"
    response = _act(
        client,
        "mark_paid",
        payment,
        amount_received_kes=payment.amount_expected_kes,
        name_checked="on",
    )
    assert response.status_code == 200
    payment.refresh_from_db()
    assert payment.status == "paid" and payment.decided_by == checker
    assert payment.order.status == Order.Status.CONFIRMED


def test_the_wrong_amount_is_refused_as_paid(admin_login, checker):
    payment = _sent()
    client = admin_login(checker)
    response = _act(
        client,
        "mark_paid",
        payment,
        amount_received_kes=payment.amount_expected_kes - 1,
        name_checked="on",
    )
    assert "must be exactly" in response.content.decode()
    payment.refresh_from_db()
    assert payment.status == "awaiting_verification"


def test_reject_and_reopen_from_the_queue(admin_login, checker):
    payment = _sent()
    client = admin_login(checker)
    _act(client, "reject", payment, note="")
    payment.refresh_from_db()
    assert payment.status == "rejected"
    _act(client, "reopen", payment, note="Found on the next page")
    payment.refresh_from_db()
    assert payment.status == "awaiting_verification"


def test_staff_without_the_permission_see_the_queue_but_cannot_decide(admin_login, staff_user):
    payment = _sent()
    client = admin_login(staff_user)
    response = client.get(QUEUE)
    assert response.status_code == 200
    form = response.context["action_form"]  # None when no action is allowed at all
    actions = {name for name, _label in form.fields["action"].choices} if form else set()
    assert not actions & {"mark_paid", "reject", "wrong_amount", "reopen", "move", "refund_sent"}
    response = _act(
        client,
        "mark_paid",
        payment,
        amount_received_kes=payment.amount_expected_kes,
        name_checked="on",
    )
    payment.refresh_from_db()
    assert payment.status == "awaiting_verification"


def test_move_and_refund_are_superuser_only(admin_login, checker, superuser):
    client = admin_login(checker)
    response = client.get(QUEUE)
    actions = {name for name, _label in response.context["action_form"].fields["action"].choices}
    assert {"mark_paid", "reject", "wrong_amount", "reopen"} <= actions
    assert not actions & {"move", "refund_sent"}
    payment = _sent()
    target = pay_now_order(payment.order.customer)
    superuser.refresh_from_db()
    client = admin_login(superuser)
    _act(client, "move", payment, reference=target.reference, note="Wrong order")
    payment.refresh_from_db()
    assert payment.order == target


def test_recording_a_refund_keeps_the_number_only_on_the_payment(admin_login, superuser):
    payment = _sent()
    Payment.objects.filter(pk=payment.pk).update(
        status="refund_due", amount_received_kes=10, decided_at=timezone.now()
    )
    client = admin_login(superuser)
    _act(
        client,
        "refund_sent",
        payment,
        payer_phone="0799000001",
        name_checked="on",
        statement_checked="on",
        note="Sent by M-Pesa",
    )
    payment.refresh_from_db()
    assert (payment.status, payment.payer_phone) == ("refunded", "0799000001")


def test_nobody_edits_or_deletes_payments_in_admin(admin_login, superuser):
    payment = _sent()
    client = admin_login(superuser)
    response = client.post(f"{QUEUE}{payment.pk}/change/", {"status": "paid"})
    assert response.status_code == 403
    assert client.get(f"{QUEUE}add/").status_code == 403
    assert client.get(f"{QUEUE}{payment.pk}/delete/").status_code == 403


def test_the_queue_warns_when_the_pochi_number_changed(admin_login, checker):
    store = StoreSettings.load()
    store.pochi_number, store.pochi_name = "0799000001", "SokoFresh Demo"
    store.save()
    payment = _sent()
    store.pochi_number = "0799000002"
    store.save()
    client = admin_login(checker)
    body = client.get(QUEUE).content.decode()
    assert "The Pochi number changed" in body
    assert "order showed a different number" in body
    assert payment.pochi_number_shown == "0799000001"


def test_only_the_superuser_can_change_the_pochi_number(admin_login, admin_role_user, superuser):
    store = StoreSettings.load()
    url = f"{ADMIN}store/storesettings/{store.pk}/change/"
    response = admin_login(admin_role_user).get(url)
    assert "pochi_number" not in response.context["adminform"].form.fields
    response = admin_login(superuser).get(url)
    assert "pochi_number" in response.context["adminform"].form.fields


def test_refused_codes_are_listed_and_can_be_marked_checked(admin_login, checker):
    order = pay_now_order()
    PaymentRefusal.objects.create(
        customer=order.customer, order=order, mpesa_code=fake_code(), reason="mpesa_code_used"
    )
    client = admin_login(checker)
    url = f"{ADMIN}payments/paymentrefusal/"
    assert client.get(url).status_code == 200
    refusal = PaymentRefusal.objects.get()
    client.post(url, {"action": "mark_checked", ACTION_CHECKBOX_NAME: [refusal.pk]})
    refusal.refresh_from_db()
    assert refusal.checked_by == checker


def test_delivered_but_unpaid_lists_pay_on_delivery_codes_without_a_paid_one(admin_login, checker):
    from apps.accounts.tests.factories import UserFactory
    from apps.orders.tests.factories import make_order

    order = make_order(UserFactory(), status=Order.Status.DELIVERED)
    make_payment(order, source="rider", status="rejected", decided_at=timezone.now())
    client = admin_login(checker)
    rows = list(client.get(QUEUE + "?queue=delivered_unpaid").context["cl"].result_list)
    assert [p.order_id for p in rows] == [order.pk]


def test_the_order_page_lists_its_codes(admin_login, staff_user):
    payment = _sent()
    client = admin_login(staff_user)
    body = client.get(f"{ADMIN}orders/order/{payment.order_id}/change/").content.decode()
    assert payment.mpesa_code in body

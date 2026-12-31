"""B1 M2: a customer sends an M-Pesa code (P-1, contract v0.5.0 agreed, D-105).

Every answer of the contract: outcomes, the 409s in order, idempotency, the
refusal list, late codes, and the payment fields on the order."""

import uuid
from datetime import timedelta
from unittest import mock

import pytest
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.orders import services as orders
from apps.orders.models import Order
from apps.orders.tests.factories import make_order
from apps.payments.models import Payment, PaymentEvent, PaymentRefusal
from apps.store.models import StoreSettings

from .factories import fake_code, make_payment, pay_now_order

pytestmark = pytest.mark.django_db

S = Order.Status


def _client(customer) -> Client:
    client = Client()
    client.force_login(customer)
    return client


def _send(client, order, code, key=None):
    return client.post(
        f"/api/v1/orders/{order.reference}/payments",
        {"mpesa_code": code},
        content_type="application/json",
        HTTP_IDEMPOTENCY_KEY=str(key or uuid.uuid4()),
    )


@pytest.fixture
def customer():
    return UserFactory()


@pytest.fixture
def client(customer):
    return _client(customer)


# --- Accepted ----------------------------------------------------------------------


def test_a_code_moves_the_order_to_checking_and_the_hold_stops_expiring(client, customer):
    order = pay_now_order(customer)
    response = _send(client, order, "test 1234ab")
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["status"] == "awaiting_verification"
    assert body["payment_status"] == "awaiting_verification"
    assert body["payments"] == [
        {
            "mpesa_code": "TEST1234AB",
            "status": "awaiting_verification",
            "submitted_at": body["payments"][0]["submitted_at"],
            "decided_at": None,
        }
    ]
    assert body["payment_instructions"] is None
    assert body["payment_attempts_left"] == 3
    assert response["Cache-Control"] == "private, no-store"
    payment = Payment.objects.get()
    assert (payment.amount_expected_kes, payment.source, payment.late) == (
        order.total_kes,
        "customer",
        False,
    )
    assert [e.action for e in payment.events.all()] == ["submitted"]
    # P7-4: no automatic end while staff check, even long after the hold.
    with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(days=2)):
        orders.expire_overdue(actor=orders.SYSTEM_COMMAND)
    order.refresh_from_db()
    assert order.status == S.AWAITING_VERIFICATION


@pytest.mark.parametrize(
    "raw", ["  tst0000777 ", "TST 000 0777", "tst\u00a00000777", "TST\t0000777"]
)
def test_spaces_and_small_letters_never_get_round_the_unique_code(client, customer, raw):
    make_payment(pay_now_order(), mpesa_code="TST0000777")
    response = _send(client, pay_now_order(customer), raw)
    assert response.status_code == 409
    assert response.json()["code"] == "mpesa_code_used"


@pytest.mark.parametrize("raw", ["TST000077", "TST00007777", "TST-000077", "TSTß000077", "", "   "])
def test_a_code_must_be_10_letters_and_digits(client, customer, raw):
    response = _send(client, pay_now_order(customer), raw)
    assert response.status_code == 422
    assert [e["field"] for e in response.json()["errors"]] == ["mpesa_code"]
    assert not Payment.objects.exists() and not PaymentRefusal.objects.exists()


# --- Late codes (D-093) ------------------------------------------------------------


@pytest.mark.parametrize("status", [S.EXPIRED, S.CANCELLED])
def test_a_code_for_an_ended_order_is_kept_as_late_and_revives_nothing(client, customer, status):
    order = pay_now_order(customer, status=status)
    response = _send(client, order, fake_code())
    assert response.status_code == 201
    assert response.json()["status"] == status
    assert response.json()["payment_status"] == "late"
    payment = Payment.objects.get()
    assert (payment.status, payment.late) == ("late", True)


def test_an_overdue_hold_is_expired_first_so_the_code_is_late(client, customer):
    order = pay_now_order(customer, reserved_until=timezone.now() - timedelta(seconds=1))
    response = _send(client, order, fake_code())
    assert response.status_code == 201
    assert response.json()["status"] == "expired"
    assert response.json()["payment_status"] == "late"
    assert order.events.filter(to_status="expired").exists()


def test_late_codes_one_at_a_time_and_at_most_three_per_order(client, customer):
    order = pay_now_order(customer, status=S.EXPIRED)
    assert _send(client, order, fake_code()).status_code == 201
    second = _send(client, order, fake_code())
    assert (second.status_code, second.json()["code"]) == (409, "payment_pending")
    Payment.objects.filter(order=order).update(status="rejected", decided_at=timezone.now())
    assert _send(client, order, fake_code()).status_code == 201
    Payment.objects.filter(order=order, status="late").update(
        status="rejected", decided_at=timezone.now()
    )
    assert _send(client, order, fake_code()).status_code == 201
    Payment.objects.filter(order=order, status="late").update(
        status="rejected", decided_at=timezone.now()
    )
    fourth = _send(client, order, fake_code())
    assert (fourth.status_code, fourth.json()["code"]) == (409, "payment_attempts_exhausted")


# --- The 409s, in order -------------------------------------------------------------


def test_pay_on_delivery_takes_no_code_here(client, customer):
    order = make_order(customer)  # pay on delivery
    response = _send(client, order, fake_code())
    assert (response.status_code, response.json()["code"]) == (409, "payment_not_expected")


@pytest.mark.parametrize("found", ["paid", "refund_due", "refunded"])
def test_a_found_code_means_already_paid(client, customer, found):
    order = pay_now_order(customer, status=S.CANCELLED if found != "paid" else S.CONFIRMED)
    make_payment(
        order,
        status=found,
        amount_received_kes=order.total_kes,
        decided_at=timezone.now(),
    )
    response = _send(client, order, fake_code())
    assert (response.status_code, response.json()["code"]) == (409, "order_already_paid")


def test_one_code_at_a_time(client, customer):
    order = pay_now_order(customer)
    assert _send(client, order, fake_code()).status_code == 201
    response = _send(client, order, fake_code())
    assert (response.status_code, response.json()["code"]) == (409, "payment_pending")


def test_a_used_code_never_says_whose_order_used_it(client, customer):
    someone_else = pay_now_order()
    make_payment(someone_else, mpesa_code="TST0000999")
    response = _send(client, pay_now_order(customer), "TST0000999")
    body = response.json()
    assert (response.status_code, body["code"]) == (409, "mpesa_code_used")
    text = str(body)
    assert someone_else.reference not in text
    assert set(body) <= {"type", "title", "status", "detail", "code", "instance", "errors"}
    assert not body.get("errors")


def test_the_precedence_of_the_409s():
    """payment_not_expected before order_already_paid before payment_pending
    before mpesa_code_used, as the contract lists them."""
    customer = UserFactory()
    client = _client(customer)
    used = make_payment(pay_now_order()).mpesa_code
    pending = pay_now_order(customer)
    make_payment(pending)
    Order.objects.filter(pk=pending.pk).update(status=S.AWAITING_VERIFICATION)
    assert _send(client, pending, used).json()["code"] == "payment_pending"
    paid = pay_now_order(customer, status=S.CONFIRMED)
    make_payment(paid, status="paid", amount_received_kes=paid.total_kes, decided_at=timezone.now())
    assert _send(client, paid, used).json()["code"] == "order_already_paid"
    assert _send(client, make_order(customer), used).json()["code"] == "payment_not_expected"


# --- Every 409 is listed for staff, once per customer, order and code ---------------


def test_every_refusal_is_listed_once_and_kept(client, customer):
    order = pay_now_order(customer)
    used = make_payment(pay_now_order()).mpesa_code
    for _ in range(3):
        assert _send(client, order, used).status_code == 409
    refusal = PaymentRefusal.objects.get()
    assert (refusal.customer, refusal.order, refusal.mpesa_code, refusal.reason, refusal.times) == (
        customer,
        order,
        used,
        "mpesa_code_used",
        3,
    )
    pod = make_order(customer)
    _send(client, pod, used)
    assert PaymentRefusal.objects.filter(order=pod, reason="payment_not_expected").count() == 1


# --- Idempotency -------------------------------------------------------------------


def test_the_same_request_twice_makes_one_payment(client, customer):
    order = pay_now_order(customer)
    key = uuid.uuid4()
    first = _send(client, order, "TST0000123", key)
    again = _send(client, order, "tst 000 0123", key)  # same code once cleaned
    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json()["reference"] == order.reference
    assert Payment.objects.count() == 1
    assert PaymentEvent.objects.count() == 1


def test_a_changed_request_with_the_same_key_is_refused(client, customer):
    order = pay_now_order(customer)
    key = uuid.uuid4()
    assert _send(client, order, fake_code(), key).status_code == 201
    other_code = _send(client, order, fake_code(), key)
    assert (other_code.status_code, other_code.json()["code"]) == (422, "idempotency_key_reused")
    other_order = _send(client, pay_now_order(customer), fake_code(), key)
    assert other_order.json()["code"] == "idempotency_key_reused"
    assert Payment.objects.count() == 1


def test_keys_are_per_customer_and_apart_from_order_keys(customer, client):
    key = uuid.uuid4()
    order = pay_now_order(customer, idempotency_key=key)  # the order's placement key
    assert _send(client, order, fake_code(), key).status_code == 201
    other = UserFactory()
    assert _send(_client(other), pay_now_order(other), fake_code(), key).status_code == 201


def test_a_missing_or_bad_key_is_400_before_the_body(client, customer):
    order = pay_now_order(customer)
    response = client.post(
        f"/api/v1/orders/{order.reference}/payments",
        {"mpesa_code": "bad"},
        content_type="application/json",
        HTTP_IDEMPOTENCY_KEY="not-a-uuid",
    )
    assert (response.status_code, response.json()["code"]) == (400, "idempotency_key_invalid")


# --- Who may send ------------------------------------------------------------------


def test_another_customers_order_is_404_and_records_nothing(client):
    order = pay_now_order()
    response = _send(client, order, fake_code())
    assert response.status_code == 404
    assert not Payment.objects.exists() and not PaymentRefusal.objects.exists()


def test_signed_out_is_401():
    response = _send(Client(), pay_now_order(), fake_code())
    assert response.status_code == 401


def test_ten_codes_an_hour_then_429(customer, client, settings):
    for _ in range(10):
        _send(client, make_order(customer), fake_code())
    response = _send(client, pay_now_order(customer), fake_code())
    assert (response.status_code, response.json()["code"]) == (429, "rate_limited")


# --- Payment fields on the order ---------------------------------------------------


def test_instructions_while_paying_with_a_pochi_number_and_attempts_after_rejections(
    client, customer
):
    store = StoreSettings.load()
    store.pochi_number, store.pochi_name = "0799000001", "SokoFresh Demo"
    store.save()
    order = pay_now_order(customer)
    detail = client.get(f"/api/v1/orders/{order.reference}").json()
    assert detail["payment_instructions"] == {
        "method": "pochi_la_biashara",
        "pochi_number": "0799000001",
        "pochi_name": "SokoFresh Demo",
    }
    for _ in range(2):  # rejected while the order waited: each used a try
        make_payment(order, status="rejected", decided_at=timezone.now(), used_attempt=True)
    make_payment(order, status="rejected", decided_at=timezone.now(), late=True)  # no try
    detail = client.get(f"/api/v1/orders/{order.reference}").json()
    assert detail["payment_attempts_left"] == 1
    assert detail["payment_status"] == "rejected"
    assert [p["status"] for p in detail["payments"]] == ["rejected"] * 3
    summary = client.get("/api/v1/orders").json()["results"][0]
    assert summary["payment_status"] == "rejected"


def test_a_refund_due_is_never_hidden_behind_a_later_code(client, customer):
    order = pay_now_order(customer, status=S.CANCELLED)
    make_payment(
        order, status="refund_due", late=True, amount_received_kes=10, decided_at=timezone.now()
    )
    make_payment(order, status="late", late=True)
    detail = client.get(f"/api/v1/orders/{order.reference}").json()
    assert detail["payment_status"] == "refund_due"
    assert detail["payments"][0]["status"] == "late"  # newest first


# --- Open orders and slots (plan §1 item 3) ----------------------------------------


def test_orders_being_checked_count_as_open():
    from apps.orders.placement import open_order_count

    customer = UserFactory()
    order = pay_now_order(customer)
    Order.objects.filter(pk=order.pk).update(status=S.AWAITING_VERIFICATION)
    assert open_order_count(customer) == 1
    # Even long after the hold (no automatic end while staff check).
    Order.objects.filter(pk=order.pk).update(reserved_until=timezone.now() - timedelta(days=1))
    assert open_order_count(customer) == 1


def test_slots_count_orders_being_checked():
    """A code waiting for staff keeps its slot place, even after the hold time."""
    from apps.delivery.quote import active_orders_q
    from apps.orders.tests.factories import make_slot

    slot = make_slot()
    order = pay_now_order(
        delivery_mode="slots",
        zone=slot.zone,
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
    )
    Order.objects.filter(pk=order.pk).update(
        status=S.AWAITING_VERIFICATION, reserved_until=timezone.now() - timedelta(hours=1)
    )
    assert Order.objects.filter(active_orders_q(timezone.now(), prefix=""), slot=slot).count() == 1


# --- Pay on delivery: its own rule (plan §3.2; the rider API comes in B3) ----------


@pytest.mark.parametrize(
    ("status", "accepted"),
    [
        (S.CONFIRMED, False),
        (S.PREPARING, False),
        (S.OUT_FOR_DELIVERY, True),
        (S.DELIVERED, True),
        (S.CANCELLED, False),
    ],
)
def test_a_delivery_code_is_taken_at_the_door_only(status, accepted):
    from apps.payments import services

    order = make_order(UserFactory(), status=status)
    rider = UserFactory()
    result = services.record_delivery_code(order=order, recorded_by=rider, code=fake_code())
    assert (result.problem is None) == accepted
    if accepted:
        payment = Payment.objects.get()
        assert (payment.status, payment.source, payment.submitted_by) == (
            "awaiting_verification",
            "rider",
            rider,
        )
        order.refresh_from_db()
        assert order.status == status  # a delivery code never changes the order
    else:
        assert result.problem == "payment_not_expected"
        assert not Payment.objects.exists()


def test_a_delivery_code_follows_the_same_code_rules():
    from apps.payments import services

    order = make_order(UserFactory(), status=S.OUT_FOR_DELIVERY)
    used = make_payment(pay_now_order()).mpesa_code
    rider = UserFactory()
    assert services.record_delivery_code(order=order, recorded_by=rider, code=used).problem == (
        "mpesa_code_used"
    )
    assert services.record_delivery_code(order=order, recorded_by=rider, code=fake_code()).created
    assert services.record_delivery_code(
        order=order, recorded_by=rider, code=fake_code()
    ).problem == ("payment_pending")
    assert PaymentRefusal.objects.filter(order=order).count() == 2


def test_a_pay_now_order_takes_no_delivery_code():
    from apps.payments import services

    result = services.record_delivery_code(
        order=pay_now_order(), recorded_by=UserFactory(), code=fake_code()
    )
    assert result.problem == "payment_not_expected"

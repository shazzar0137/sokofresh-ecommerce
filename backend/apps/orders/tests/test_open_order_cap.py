"""D-098/D-099 (KI-044): at most ``StoreSettings.max_open_orders`` open orders per
customer; 409 ``too_many_open_orders`` on POST /orders."""

import threading
import uuid
from datetime import timedelta

import pytest
from django.db import IntegrityError, connections, transaction
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.basket.models import BasketLine
from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import DeliveryZone
from apps.orders.models import Order
from apps.store.models import StoreSettings

from .factories import make_address, make_order, make_slot
from .test_place_order import available, body_for, place, product, put_in_basket, store

pytestmark = pytest.mark.django_db

OPEN = [
    ("awaiting_payment", "pay_now", 30),  # hold still open
    ("confirmed", "pay_on_delivery", None),
    ("preparing", "pay_on_delivery", None),
    ("out_for_delivery", "pay_on_delivery", None),
]
NOT_OPEN = [
    ("awaiting_payment", "pay_now", -1),  # hold ended, not yet expired
    ("expired", "pay_now", -1),
    ("cancelled", "pay_on_delivery", None),
    ("delivered", "pay_on_delivery", None),
]


def _order(customer, status, timing, hold_minutes):
    return make_order(
        customer,
        status=status,
        payment_timing=timing,
        reserved_until=None
        if hold_minutes is None
        else timezone.now() + timedelta(minutes=hold_minutes),
    )


@pytest.fixture
def customer():
    return UserFactory()


@pytest.fixture
def client(customer):
    c = Client()
    c.force_login(customer)
    return c


@pytest.fixture
def zone():
    return DeliveryZoneFactory(slug="kilimani", county="nairobi", mode="slots", fee_kes=150)


def test_the_cap_defaults_to_5_and_counts_only_open_orders(client, customer, zone):
    assert StoreSettings.load().max_open_orders == 5
    for status, timing, hold in OPEN:
        _order(customer, status, timing, hold)
    _order(customer, "confirmed", "pay_on_delivery", None)  # 5 open now
    for status, timing, hold in NOT_OPEN:
        _order(customer, status, timing, hold)
    _order(UserFactory(), "confirmed", "pay_on_delivery", None)  # someone else's
    item = product(stock=10, price=100)
    put_in_basket(customer, item, 2)
    address = make_address(customer, zone)
    answer = place(client, body_for(address, slot=make_slot(zone), total=350)).json()
    assert answer["status"] == 409 and answer["code"] == "too_many_open_orders"
    assert (answer["limit"], answer["open_orders"]) == (5, 5)
    assert answer["totals"] == {
        "subtotal_kes": 200,
        "kit_savings_kes": 0,
        "delivery_fee_kes": 150,
        "total_kes": 350,
    }
    assert available(item) == 10 and BasketLine.objects.filter(basket__user=customer).count() == 1
    assert Order.objects.filter(customer=customer).count() == 9  # nothing written


@pytest.mark.parametrize(("status", "timing", "hold"), NOT_OPEN)
def test_orders_that_are_not_open_do_not_count(client, customer, zone, status, timing, hold):
    store(max_open_orders=1)
    _order(customer, status, timing, hold)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    response = place(client, body_for(address, slot=make_slot(zone), total=250))
    assert response.status_code == 201, (status, response.json())


@pytest.mark.parametrize(("status", "timing", "hold"), OPEN)
def test_each_open_state_counts(client, customer, zone, status, timing, hold):
    store(max_open_orders=1)
    _order(customer, status, timing, hold)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    answer = place(client, body_for(address, slot=make_slot(zone), total=250)).json()
    assert answer["code"] == "too_many_open_orders" and answer["limit"] == 1


def test_the_owner_can_change_the_cap_in_store_settings(client, customer, zone):
    store(max_open_orders=2)
    put_in_basket(customer, product(stock=10), 1)
    address = make_address(customer, zone)
    slot = make_slot(zone, capacity=10)
    assert place(client, body_for(address, slot=slot, total=250)).status_code == 201
    put_in_basket(customer, product(stock=10), 1)
    assert place(client, body_for(address, slot=slot, total=250)).status_code == 201
    put_in_basket(customer, product(stock=10), 1)
    answer = place(client, body_for(address, slot=slot, total=250)).json()
    assert (answer["code"], answer["limit"], answer["open_orders"]) == (
        "too_many_open_orders",
        2,
        2,
    )


@pytest.mark.parametrize("value", [0, 21])
def test_the_cap_stays_between_1_and_20(value):
    row = StoreSettings.load()
    row.max_open_orders = value
    with pytest.raises(IntegrityError), transaction.atomic():
        row.save()


def test_a_retry_still_gets_its_order_after_the_cap_is_reached(client, customer, zone):
    """Checked after the idempotency replay: the order that reached the cap is
    replayed, not refused."""
    store(max_open_orders=1)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    body = body_for(address, slot=make_slot(zone), total=250)
    key = str(uuid.uuid4())
    first = place(client, body, key)
    again = place(client, body, key)
    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json()["reference"] == first.json()["reference"]


def test_the_cap_comes_before_the_other_409s(client, customer, zone):
    store(max_open_orders=1)
    _order(customer, "confirmed", "pay_on_delivery", None)
    put_in_basket(customer, product(stock=0), 1)  # out of stock too
    DeliveryZone.objects.filter(pk=zone.pk).update(is_active=False)  # and zone off
    address = make_address(customer, zone)
    answer = place(client, body_for(address, slot=make_slot(zone), total=1)).json()
    assert answer["code"] == "too_many_open_orders"
    assert answer["totals"]["delivery_fee_kes"] is None  # no fee without an active zone


def test_field_errors_still_come_before_the_cap(client, customer, zone):
    store(max_open_orders=1)
    _order(customer, "confirmed", "pay_on_delivery", None)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    response = place(client, body_for(address, total=250))  # slot zone without a slot
    assert response.status_code == 422 and response.json()["code"] == "validation_error"


@pytest.mark.django_db(transaction=True)
def test_parallel_placements_at_the_cap_never_go_over_it():
    """4 open orders, cap 5, two Place-order presses at once (different keys): the
    count is taken under the basket row lock, so one order is placed and the other
    request finds the basket empty: never a 6th open order."""
    customer = UserFactory()
    zone = DeliveryZoneFactory(slug="cap-race", county="nairobi", mode="slots")
    for _ in range(4):
        _order(customer, "confirmed", "pay_on_delivery", None)
    item = product(stock=10)
    put_in_basket(customer, item, 1)
    address = make_address(customer, zone)
    body = body_for(address, slot=make_slot(zone, capacity=10), total=250)
    barrier = threading.Barrier(2)
    results: list = [None, None]

    def send(index):
        try:
            c = Client()
            c.force_login(customer)
            barrier.wait(timeout=10)
            response = place(c, body)
            results[index] = (response.status_code, response.json().get("code"))
        finally:
            connections.close_all()

    threads = [threading.Thread(target=send, args=(i,)) for i in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not [t for t in threads if t.is_alive()]
    assert sorted(results) == [(201, None), (400, "basket_empty")], results
    open_count = Order.objects.filter(customer=customer).exclude(status="cancelled").count()
    assert open_count == 5 and available(item) == 9
    # A refilled basket is then refused by the cap.
    put_in_basket(customer, product(), 1)
    c = Client()
    c.force_login(customer)
    answer = place(
        c,
        body_for(
            address, slot=make_slot(zone, capacity=10, starts_in=timedelta(days=2)), total=250
        ),
    ).json()
    assert (answer["code"], answer["open_orders"]) == ("too_many_open_orders", 5)

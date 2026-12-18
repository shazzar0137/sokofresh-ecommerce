"""Milestone 8: fixes from the four independent reviews of WS-3."""

import threading
import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest import mock

import pytest
from django.db import IntegrityError, connections
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.basket.models import BasketLine
from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import MAX_ADDRESSES_PER_CUSTOMER, Address, DeliverySlot
from apps.delivery.tests import test_addresses_api as addresses
from apps.inventory import services as stock
from apps.orders import placement, services
from apps.orders.models import Order
from apps.orders.services import Actor

from .factories import make_address, make_order, make_slot
from .test_place_order import body_for, place, product, put_in_basket, store

pytestmark = pytest.mark.django_db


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


# --- SEC-104: no Google call for a customer already at the address limit ----------------


def test_a_customer_at_the_address_limit_costs_no_google_call(client, customer, zone, settings):
    settings.GEO_BACKEND = "apps.delivery.tests.test_addresses_api.CountingGeo"
    addresses.CALLS.clear()
    for _ in range(MAX_ADDRESSES_PER_CUSTOMER):
        make_address(customer, zone)
    response = client.post(
        "/api/v1/addresses", addresses._body(pin_confirmed=True), content_type="application/json"
    )
    assert response.status_code == 409 and response.json()["code"] == "address_limit"
    assert addresses.CALLS == []


# --- DB M-1: deleting an address while an order is placed with it -----------------------


@pytest.mark.django_db(transaction=True)
def test_deleting_an_address_while_placing_an_order_with_it_is_not_a_500():
    """Placement holds a no-key lock on the address; the delete waits, then sees
    the committed order and clears the order's link (the copy stays on the order)."""
    customer = UserFactory()
    zone = DeliveryZoneFactory(slug="del-race", county="nairobi", mode="slots")
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    body = body_for(address, slot=make_slot(zone), total=250)
    placement_holds_address = threading.Event()
    delete_started = threading.Event()
    real_lock_levels = stock.lock_levels
    results: dict = {}

    def slow_lock_levels(ids):
        levels = real_lock_levels(ids)  # the address row is already locked by now
        placement_holds_address.set()
        delete_started.wait(timeout=10)
        threading.Event().wait(0.3)  # let the delete reach its row lock (evidence only)
        return levels

    def place_it():
        try:
            c = Client()
            c.force_login(customer)
            results["place"] = place(c, body).status_code
        finally:
            connections.close_all()

    def delete_it():
        try:
            placement_holds_address.wait(timeout=10)
            c = Client()
            c.force_login(customer)
            delete_started.set()
            results["delete"] = c.delete(f"/api/v1/addresses/{address.public_id}").status_code
        finally:
            connections.close_all()

    with mock.patch.object(stock, "lock_levels", side_effect=slow_lock_levels):
        threads = [threading.Thread(target=place_it), threading.Thread(target=delete_it)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
    assert results == {"place": 201, "delete": 204}, results
    order = Order.objects.get(customer=customer)
    assert order.address_id is None and order.address_text  # the snapshot stays
    assert not Address.objects.filter(pk=address.pk).exists()


# --- DB L-3: the order copies the slot times from the locked row --------------------------


def test_slot_times_are_copied_from_the_locked_slot_row(client, customer, zone):
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    slot = make_slot(zone)
    moved = slot.starts_at + timedelta(hours=1)
    real = placement._slot_field

    def staff_move_the_slot_meanwhile(found_zone, slot_id):
        found = real(found_zone, slot_id)
        DeliverySlot.objects.filter(pk=found.pk).update(
            starts_at=moved, ends_at=moved + timedelta(hours=2)
        )
        return found

    with mock.patch.object(placement, "_slot_field", side_effect=staff_move_the_slot_meanwhile):
        response = place(client, body_for(address, slot=slot, total=250))
    assert response.status_code == 201, response.json()
    order = Order.objects.get(reference=response.json()["reference"])
    assert order.slot_starts_at == moved


# --- SEC-106 / plan §5.3: the idempotency backstop is never a 500 -----------------------------


class _DatabaseCause(Exception):
    """Stands in for the psycopg error Django chains as ``__cause__``."""

    def __init__(self, constraint):
        super().__init__(constraint)
        self.diag = SimpleNamespace(constraint_name=constraint)


def _integrity(constraint):
    error = IntegrityError("duplicate key")
    error.__cause__ = _DatabaseCause(constraint)
    return error


def _key_clash():
    return _integrity(placement.KEY_CONSTRAINT)


@pytest.mark.parametrize("same_request", [True, False])
def test_a_key_constraint_clash_becomes_a_replay_or_422(client, customer, zone, same_request):
    address = make_address(customer, zone)
    slot = make_slot(zone)
    body = body_for(address, slot=slot, total=250)
    key = uuid.uuid4()
    existing = make_order(
        customer,
        idempotency_key=key,
        request_hash=placement.canonical_hash(
            {**body, "expected_total_kes": 250 if same_request else 999}
        ),
    )
    with mock.patch.object(placement, "_place_order", side_effect=_key_clash()):
        response = place(client, body, str(key))
    if same_request:
        assert response.status_code == 200 and response.json()["reference"] == existing.reference
    else:
        assert response.status_code == 422
        assert response.json()["code"] == "idempotency_key_reused"


def test_other_integrity_errors_are_not_hidden(customer, zone):
    error = _integrity("another")
    with mock.patch.object(placement, "_place_order", side_effect=error):
        with pytest.raises(IntegrityError):
            placement.place_order(
                customer,
                uuid.uuid4(),
                {
                    "address": uuid.uuid4(),
                    "payment_timing": "pay_now",
                    "slot": None,
                    "expected_total_kes": 1,
                },
            )


# --- M5: checkout answers are never cached -----------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "/api/v1/addresses"), ("get", "/api/v1/orders"), ("post", "/api/v1/orders")],
)
def test_checkout_answers_are_private_and_not_stored(client, method, path):
    response = getattr(client, method)(path, {}, content_type="application/json")
    assert response["Cache-Control"] == "private, no-store"


# --- L9: one clock for a status change ----------------------------------------------------------


def test_a_status_event_has_the_same_time_as_the_order_change(customer):
    order = make_order(customer)
    staff = Actor("staff", UserFactory(is_staff=True), "admin")
    changed = services.transition(order, Order.Status.PREPARING, staff)
    event = changed.events.order_by("id").last()
    assert event.changed_at == Order.objects.get(pk=order.pk).updated_at


# --- M3: the quote and placement agree ------------------------------------------------------------


@pytest.mark.parametrize("problem", [False, True])
def test_the_quote_total_places_and_its_stock_flag_predicts_out_of_stock(
    client, customer, zone, problem
):
    """CD-8: the quote's total_kes is what placement accepts as
    expected_total_kes, and has_stock_problems is true exactly when placing would
    be refused with out_of_stock."""
    store(free_delivery_threshold_kes=None)
    item = product(stock=2 if problem else 10, price=130)
    put_in_basket(customer, item, 3, minutes_ago=5)
    put_in_basket(customer, product(price=70), 2)
    address = make_address(customer, zone)
    slot = make_slot(zone)
    quote = client.post(
        "/api/v1/delivery/quote",
        {"address": str(address.public_id)},
        content_type="application/json",
    ).json()
    assert quote["has_stock_problems"] is problem
    response = place(client, body_for(address, slot=slot, total=quote["total_kes"]))
    if problem:
        assert response.status_code == 409 and response.json()["code"] == "out_of_stock"
        assert response.json()["totals"]["total_kes"] == quote["total_kes"]
    else:
        assert response.status_code == 201, response.json()
        assert response.json()["totals"]["total_kes"] == quote["total_kes"]
        assert not BasketLine.objects.filter(basket__user=customer).exists()

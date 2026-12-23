"""Milestone 8: fixes from the four independent reviews of WS-3."""

import threading
import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest import mock

import pytest
from django.db import IntegrityError, connections
from django.test import Client
from django.utils import timezone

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


# --- QA review M1-M3: exact boundaries decided in the database -------------------------------


def _held_pay_now_order(zone, slot, product_item, quantity=1, minutes=30):
    """A pay-now order holding stock and a slot place, as placement leaves it."""
    from django.db import transaction

    from apps.orders.models import OrderReservation

    order = make_order(
        UserFactory(),
        zone=zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
        payment_timing="pay_now",
        status="awaiting_payment",
        reserved_until=timezone.now() + timedelta(minutes=minutes),
    )
    with transaction.atomic():
        reservation = OrderReservation.objects.create(
            order=order, product=product_item, quantity=quantity
        )
        stock.take_for_reservation(
            reservation, stock.lock_levels([product_item.pk])[product_item.pk]
        )
    return order


def _at(moment):
    return mock.patch("django.utils.timezone.now", return_value=moment)


@pytest.mark.parametrize("offset_us", [0, -1])
def test_the_expiry_command_uses_the_exact_hold_end(zone, offset_us):
    """reserved_until <= now is overdue: at the hold end exactly the command expires
    the order and returns its stock; 1 µs before, it does nothing."""
    from django.core.management import call_command

    from apps.inventory.models import StockLevel

    item = product(stock=1)
    order = _held_pay_now_order(zone, make_slot(zone), item)
    with _at(order.reserved_until + timedelta(microseconds=offset_us)):
        call_command("expire_unpaid_orders")
    order.refresh_from_db()
    expired = offset_us == 0
    assert order.status == ("expired" if expired else "awaiting_payment")
    assert StockLevel.objects.get(product=item).quantity_available == (1 if expired else 0)


@pytest.mark.parametrize("offset_us", [0, -1])
def test_a_slot_place_frees_at_the_exact_hold_end(client, customer, zone, offset_us):
    """The same boundary in the slot count: the quote and placement agree."""
    slot = make_slot(zone, capacity=1)
    held = _held_pay_now_order(zone, slot, product(stock=5))
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    free = offset_us == 0
    with _at(held.reserved_until + timedelta(microseconds=offset_us)):
        quote = client.post(
            "/api/v1/delivery/quote",
            {"address": str(address.public_id)},
            content_type="application/json",
        ).json()
        response = place(client, body_for(address, slot=slot, total=250))
    offered = next(s for s in quote["slots"] if s["id"] == str(slot.public_id))
    assert offered["is_available"] is free
    if free:
        assert response.status_code == 201, response.json()
    else:
        assert response.json()["code"] == "slot_full"


@pytest.mark.parametrize("offset_us", [0, -1])
def test_a_slot_closes_at_its_exact_cutoff(client, customer, zone, offset_us):
    """cutoff_at <= now is closed: at the cut-off exactly placement says
    slot_unavailable and the quote shows it unavailable; 1 µs before, both accept."""
    slot = make_slot(zone)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    closed = offset_us == 0
    with _at(slot.cutoff_at + timedelta(microseconds=offset_us)):
        quote = client.post(
            "/api/v1/delivery/quote",
            {"address": str(address.public_id)},
            content_type="application/json",
        ).json()
        response = place(client, body_for(address, slot=slot, total=250))
    offered = next(s for s in quote["slots"] if s["id"] == str(slot.public_id))
    assert offered["is_available"] is not closed
    if closed:
        assert response.json()["code"] == "slot_unavailable"
    else:
        assert response.status_code == 201, response.json()


@pytest.mark.parametrize(
    ("status", "timing", "hold_open", "fills_slot"),
    [
        ("cancelled", "pay_on_delivery", None, False),
        ("expired", "pay_now", False, False),
        ("awaiting_payment", "pay_now", False, False),  # hold ended, not yet expired
        ("awaiting_payment", "pay_now", True, True),
        ("confirmed", "pay_on_delivery", None, True),
        ("preparing", "pay_on_delivery", None, True),
        ("out_for_delivery", "pay_on_delivery", None, True),
        ("delivered", "pay_on_delivery", None, True),
    ],
)
def test_which_orders_fill_a_slot_place(
    client, customer, zone, status, timing, hold_open, fills_slot
):
    slot = make_slot(zone, capacity=1)
    make_order(
        UserFactory(),
        zone=zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
        payment_timing=timing,
        status=status,
        reserved_until=None
        if hold_open is None
        else timezone.now() + timedelta(minutes=30 if hold_open else -1),
    )
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    response = place(client, body_for(address, slot=slot, total=250))
    if fills_slot:
        assert response.json()["code"] == "slot_full", status
    else:
        assert response.status_code == 201, (status, response.json())


# --- QA L2: the customer history shape is fixed before serialisation ---------------------------


def test_order_data_history_holds_status_and_time_only(customer):
    from apps.orders import reads

    order = make_order(customer)
    staff = Actor("staff", UserFactory(is_staff=True), "admin")
    services.transition(order, Order.Status.CANCELLED, staff, reason="other", note="secret")
    loaded = reads.orders_for(customer).get(pk=order.pk)
    assert [set(h) for h in reads.order_data(loaded)["history"]] == [{"status", "changed_at"}]


# --- QA L8: shelf-count input checks ----------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "code"),
    [
        (True, "invalid_quantity"),
        (2.0, "invalid_quantity"),
        (-1, "negative_stock"),
        (stock.MAX_STOCK + 1, "quantity_too_large"),
    ],
)
def test_shelf_count_input_is_checked(value, code):
    item = product(stock=3)
    with pytest.raises(stock.StockError) as caught:
        stock.set_stock_from_count(item, value)
    assert caught.value.code == code


# --- D-099 / CD-10: the quote re-checks the saved pin like placement ---------------------------


def _quote(client, address):
    return client.post(
        "/api/v1/delivery/quote",
        {"address": str(address.public_id)},
        content_type="application/json",
    )


def test_the_quote_refuses_a_pin_whose_zone_moved_county(client, customer, zone):
    from apps.delivery.models import DeliveryZone

    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    DeliveryZone.objects.filter(pk=zone.pk).update(county="kiambu")
    response = _quote(client, address)
    assert response.status_code == 422
    assert response.json()["code"] == "address_outside_zone"
    assert response.json()["pin_county"] == "nairobi"


def test_the_quote_refuses_a_pin_outside_the_fast_radius(client, customer):
    from decimal import Decimal

    store(
        dispatch_latitude=Decimal("-1.286389"),
        dispatch_longitude=Decimal("36.817223"),
        fast_radius_km=5,
    )
    fast = DeliveryZoneFactory(
        slug="cbd", county="nairobi", mode="fast", eta_min_minutes=45, eta_max_minutes=90
    )
    put_in_basket(customer, product(), 1)
    far = make_address(customer, fast, latitude=Decimal("-1.400000"))  # about 13 km out
    near = make_address(customer, fast, latitude=Decimal("-1.283000"))
    assert _quote(client, far).json()["code"] == "address_outside_zone"
    assert _quote(client, near).status_code == 200


def test_quote_and_placement_agree_on_a_pin_that_no_longer_fits(client, customer, zone):
    """A quote never promises what placement refuses (CD-10)."""
    from apps.delivery.models import DeliveryZone

    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    slot = make_slot(zone)
    DeliveryZone.objects.filter(pk=zone.pk).update(county="machakos")
    quote = _quote(client, address).json()
    placed = place(client, body_for(address, slot=slot, total=250)).json()
    assert quote["code"] == placed["code"] == "address_outside_zone"


def test_the_quote_says_basket_empty_before_checking_the_pin(client, customer, zone):
    from apps.delivery.models import DeliveryZone

    address = make_address(customer, zone)
    DeliveryZone.objects.filter(pk=zone.pk).update(county="kiambu")
    response = _quote(client, address)
    assert response.status_code == 400 and response.json()["code"] == "basket_empty"

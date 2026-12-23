"""POST /api/v1/orders (contract v0.4.0 C-7; plan §5.1–5.4). Real PostgreSQL,
real views. Google is never called while placing (a geo backend that fails on
any call is installed for every test here)."""

import hashlib
import threading
import uuid
from datetime import timedelta
from decimal import Decimal
from unittest import mock

import pytest
from django.db import connections
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.basket.models import Basket, BasketLine
from apps.catalogue.tests.factories import (
    DeliveryZoneFactory,
    MealKitFactory,
    MealKitItemFactory,
    ProductFactory,
)
from apps.delivery.models import DeliveryZone
from apps.inventory.models import StockLevel, StockMovement
from apps.orders import placement
from apps.orders.models import Order, OrderReservation
from apps.store.models import StoreSettings

from .factories import make_address, make_order, make_slot

ORDERS = "/api/v1/orders"


class NoGoogle:
    """Any Google call while placing an order fails the test."""

    def geocode(self, *args):  # pragma: no cover - must never run
        raise AssertionError("Google Geocoding called while placing an order")

    def eta_minutes(self, *args):  # pragma: no cover
        raise AssertionError("Google Routes called while placing an order")


@pytest.fixture(autouse=True)
def no_google(settings):
    settings.GEO_BACKEND = "apps.orders.tests.test_place_order.NoGoogle"


def product(stock=10, price=100, low=None, **kwargs):
    item = ProductFactory(price_kes=price, **kwargs)
    StockLevel.objects.update_or_create(
        product=item, defaults={"quantity_available": stock, "low_stock_threshold": low}
    )
    return item


def kit(price=250, parts=((2, 10), (1, 10))):
    meal_kit = MealKitFactory(price_kes=price)
    items = []
    for per_kit, stock in parts:
        part = product(stock=stock)
        MealKitItemFactory(meal_kit=meal_kit, product=part, quantity=per_kit)
        items.append(part)
    return meal_kit, items


def put_in_basket(customer, item, quantity, *, minutes_ago=0):
    basket, _ = Basket.objects.get_or_create(user=customer)
    is_kit = not hasattr(item, "category_id")
    line = BasketLine.objects.create(
        basket=basket,
        product=None if is_kit else item,
        meal_kit=item if is_kit else None,
        quantity=quantity,
        price_seen_kes=item.price_kes,
    )
    if minutes_ago:
        BasketLine.objects.filter(pk=line.pk).update(
            created_at=timezone.now() - timedelta(minutes=minutes_ago)
        )
    return line


def store(**values):
    StoreSettings.objects.update_or_create(singleton=True, defaults=values)


def available(item) -> int:
    return StockLevel.objects.get(product=item).quantity_available


@pytest.fixture
def customer(db):
    return UserFactory()


@pytest.fixture
def client(customer):
    c = Client()
    c.force_login(customer)
    return c


@pytest.fixture
def slots_zone(db):
    return DeliveryZoneFactory(slug="kilimani", county="nairobi", mode="slots", fee_kes=150)


@pytest.fixture
def fast_zone(db):
    store(
        **{
            "dispatch_latitude": Decimal("-1.286389"),
            "dispatch_longitude": Decimal("36.817223"),
        }
    )
    return DeliveryZoneFactory(
        slug="cbd",
        county="nairobi",
        mode="fast",
        fee_kes=200,
        eta_min_minutes=45,
        eta_max_minutes=90,
    )


def place(client, body, key=None, **headers):
    key = str(uuid.uuid4()) if key is None else key
    return client.post(
        ORDERS, body, content_type="application/json", headers={"Idempotency-Key": key, **headers}
    )


def body_for(address, *, slot=None, total, timing="pay_now", **extra):
    return {
        "address": str(address.public_id),
        "payment_timing": timing,
        "slot": str(slot.public_id) if slot else None,
        "expected_total_kes": total,
        **extra,
    }


def nothing_written(customer, lines_before, stock_before):
    assert not Order.objects.filter(customer=customer).exists()
    assert BasketLine.objects.filter(basket__user=customer).count() == lines_before
    for item, quantity in stock_before.items():
        assert available(item) == quantity


# --- Success ------------------------------------------------------------------------------


@pytest.mark.django_db
def test_slot_zone_pay_now_places_reserves_and_empties_the_basket(client, customer, slots_zone):
    tomatoes, kale = product(stock=10, price=120), product(stock=5, price=80)
    put_in_basket(customer, tomatoes, 3, minutes_ago=5)
    put_in_basket(customer, kale, 2)
    address = make_address(customer, slots_zone)
    slot = make_slot(slots_zone)
    before = timezone.now()
    response = place(client, body_for(address, slot=slot, total=3 * 120 + 2 * 80 + 150))
    assert response.status_code == 201, response.json()
    data = response.json()
    order = Order.objects.get(reference=data["reference"])
    assert data["status"] == "awaiting_payment" and order.customer == customer
    assert data["totals"] == {
        "subtotal_kes": 520,
        "kit_savings_kes": 0,
        "delivery_fee_kes": 150,
        "total_kes": 670,
    }
    # QA L3: measured from the order's own time, not from how slow the runner is.
    hold = order.reserved_until - order.placed_at
    assert abs(hold - timedelta(minutes=30)) < timedelta(seconds=1)
    assert order.placed_at >= before
    assert [(line["slug"], line["quantity"]) for line in data["lines"]] == [
        (tomatoes.slug, 3),
        (kale.slug, 2),
    ]  # basket order, oldest first
    assert data["delivery"]["mode"] == "slots" and data["delivery"]["eta_min_minutes"] is None
    assert data["delivery"]["slot"]["starts_at"].endswith("+03:00")
    assert data["history"][0]["status"] == "awaiting_payment" and len(data["history"]) == 1
    assert (available(tomatoes), available(kale)) == (7, 3)
    assert not BasketLine.objects.filter(basket__user=customer).exists()
    reservations = {r.product_id: r.quantity for r in order.reservations.all()}
    assert reservations == {tomatoes.pk: 3, kale.pk: 2}
    for reservation in order.reservations.all():
        movement = StockMovement.objects.get(reservation=reservation)
        assert movement.change == -reservation.quantity and movement.reason == "order_reserved"
    event = order.events.get()
    assert (event.from_status, event.actor_kind, event.actor, event.source) == (
        "",
        "customer",
        customer,
        "api",
    )
    assert order.address_text == address.address_text  # snapshot


@pytest.mark.django_db
def test_fast_zone_pay_on_delivery_copies_the_zone_estimate(client, customer, fast_zone):
    item = product(stock=4, price=500)
    put_in_basket(customer, item, 2)
    address = make_address(customer, fast_zone, latitude=Decimal("-1.283000"))
    response = place(client, body_for(address, total=1000 + 200, timing="pay_on_delivery"))
    assert response.status_code == 201, response.json()
    data = response.json()
    assert data["status"] == "confirmed" and data["reserved_until"] is None
    assert data["delivery"]["slot"] is None
    assert (data["delivery"]["eta_min_minutes"], data["delivery"]["eta_max_minutes"]) == (45, 90)
    assert available(item) == 2


@pytest.mark.django_db
def test_kits_reserve_their_parts_and_share_stock_with_product_lines(client, customer, slots_zone):
    meal_kit, (rice, beans) = kit(price=250, parts=((2, 10), (1, 10)))  # parts 100 + 100 each
    put_in_basket(customer, meal_kit, 2, minutes_ago=5)
    put_in_basket(customer, rice, 3)
    address = make_address(customer, slots_zone)
    slot = make_slot(slots_zone)
    total = 2 * 250 + 3 * 100 + 150
    response = place(client, body_for(address, slot=slot, total=total))
    assert response.status_code == 201, response.json()
    data = response.json()
    assert data["totals"]["kit_savings_kes"] == 2 * (300 - 250)
    assert data["lines"][0]["parts"] == [
        {"slug": rice.slug, "name_en": rice.name_en, "name_sw": rice.name_sw, "quantity": 2},
        {"slug": beans.slug, "name_en": beans.name_en, "name_sw": beans.name_sw, "quantity": 1},
    ]
    order = Order.objects.get(reference=data["reference"])
    assert {r.product_id: r.quantity for r in order.reservations.all()} == {
        rice.pk: 2 * 2 + 3,  # one reservation per product
        beans.pk: 2,
    }
    assert (available(rice), available(beans)) == (3, 8)


@pytest.mark.django_db
def test_free_delivery_threshold_applies(client, customer, slots_zone):
    store(free_delivery_threshold_kes=1000)
    put_in_basket(customer, product(price=500), 2)
    address = make_address(customer, slots_zone)
    response = place(client, body_for(address, slot=make_slot(slots_zone), total=1000))
    assert response.status_code == 201, response.json()
    assert response.json()["totals"]["delivery_fee_kes"] == 0


@pytest.mark.django_db
def test_a_reference_collision_is_regenerated(client, customer, slots_zone):
    taken = make_order(UserFactory())
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    fresh = "SF-ABCDEFGH"
    with mock.patch.object(placement, "new_reference", side_effect=[taken.reference, fresh]):
        response = place(client, body_for(address, slot=make_slot(slots_zone), total=250))
    assert response.status_code == 201, response.json()
    assert response.json()["reference"] == fresh


# --- Idempotency ----------------------------------------------------------------------------


@pytest.mark.django_db
def test_an_identical_retry_replays_the_order_without_reserving_again(client, customer, slots_zone):
    item = product(stock=10)
    put_in_basket(customer, item, 2)
    address = make_address(customer, slots_zone)
    body = body_for(address, slot=make_slot(slots_zone), total=350)
    key = str(uuid.uuid4())
    first = place(client, body, key)
    assert first.status_code == 201
    put_in_basket(customer, product(), 1)  # the basket changed since: still a replay
    # Header and UUID letter case do not matter; extra fields are ignored.
    second = place(client, {**body, "address": body["address"].upper(), "note": "x"}, key.upper())
    assert second.status_code == 200, second.json()
    assert second.json() == first.json()
    assert available(item) == 8 and Order.objects.count() == 1
    assert OrderReservation.objects.count() == 1
    assert BasketLine.objects.filter(basket__user=customer).count() == 1  # untouched


@pytest.mark.django_db
def test_the_same_key_for_a_different_request_is_refused_after_it_placed_an_order(
    client, customer, slots_zone
):
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    body = body_for(address, slot=make_slot(slots_zone), total=250)
    key = str(uuid.uuid4())
    assert place(client, body, key).status_code == 201
    put_in_basket(customer, product(), 1)
    response = place(client, {**body, "payment_timing": "pay_on_delivery"}, key)
    assert response.status_code == 422
    assert response.json()["code"] == "idempotency_key_reused"
    assert Order.objects.count() == 1


@pytest.mark.django_db
def test_a_refused_request_records_nothing_so_its_key_can_be_sent_again(
    client, customer, slots_zone
):
    item = product(stock=1)
    put_in_basket(customer, item, 2)
    address = make_address(customer, slots_zone)
    slot = make_slot(slots_zone)
    key = str(uuid.uuid4())
    refused = place(client, body_for(address, slot=slot, total=350), key)
    assert refused.status_code == 409 and refused.json()["code"] == "out_of_stock"
    BasketLine.objects.filter(basket__user=customer).update(quantity=1)
    # Same key, different total: checked afresh, not 422.
    response = place(client, body_for(address, slot=slot, total=250), key)
    assert response.status_code == 201, response.json()


@pytest.mark.django_db
@pytest.mark.parametrize("header", [None, "", "not-a-uuid", "1234"])
def test_a_missing_or_bad_key_is_400_before_the_body_is_checked(client, header):
    headers = {} if header is None else {"Idempotency-Key": header}
    response = client.post(
        ORDERS, {"address": "nope"}, content_type="application/json", headers=headers
    )
    assert response.status_code == 400
    assert response.json()["code"] == "idempotency_key_invalid"


def test_the_canonical_hash_follows_the_contract():
    address, slot = uuid.uuid4(), uuid.uuid4()
    base = {
        "address": address,
        "payment_timing": "pay_now",
        "slot": slot,
        "expected_total_kes": 670,
    }
    expected = (
        f'{{"address":"{address}","expected_total_kes":670,'
        f'"payment_timing":"pay_now","slot":"{slot}"}}'
    )

    assert placement.canonical_hash(base) == hashlib.sha256(expected.encode()).hexdigest()
    assert placement.canonical_hash({**base, "address": str(address).upper()}) == (
        placement.canonical_hash(base)
    )
    assert placement.canonical_hash({**base, "slot": None}) != placement.canonical_hash(base)


# --- Checks in the contract's order -------------------------------------------------------


@pytest.mark.django_db
@pytest.mark.parametrize(
    "body",
    [
        {},
        {"address": "x", "payment_timing": "pay_now", "expected_total_kes": 1},
        {"address": str(uuid.uuid4()), "payment_timing": "card", "expected_total_kes": 1},
        {"address": str(uuid.uuid4()), "payment_timing": "pay_now", "expected_total_kes": -1},
    ],
)
def test_a_bad_body_is_422(client, body):
    response = place(client, body)
    assert response.status_code == 422 and response.json()["code"] == "validation_error"


@pytest.mark.django_db
def test_an_empty_basket_is_400(client, customer, slots_zone):
    address = make_address(customer, slots_zone)
    response = place(client, body_for(address, slot=make_slot(slots_zone), total=150))
    assert response.status_code == 400 and response.json()["code"] == "basket_empty"


@pytest.mark.django_db
def test_field_errors_for_address_and_slot(client, customer, slots_zone, fast_zone):
    item = product()
    put_in_basket(customer, item, 1)
    mine = make_address(customer, slots_zone)
    theirs = make_address(UserFactory(), slots_zone)
    fast_address = make_address(customer, fast_zone)
    slot = make_slot(slots_zone)
    other_zone_slot = make_slot(DeliveryZoneFactory(mode="slots"))
    cases = [
        (body_for(theirs, slot=slot, total=250), "address"),  # another customer's: no hint
        ({**body_for(mine, total=250), "address": str(uuid.uuid4())}, "address"),
        (body_for(mine, total=250), "slot"),  # slot zone without a slot
        (body_for(mine, slot=other_zone_slot, total=250), "slot"),
        ({**body_for(mine, total=250), "slot": str(uuid.uuid4())}, "slot"),
        (body_for(fast_address, slot=slot, total=300), "slot"),  # fast zone with a slot
    ]
    for body, field in cases:
        response = place(client, body)
        assert response.status_code == 422, (field, response.json())
        assert response.json()["code"] == "validation_error"
        assert [e["field"] for e in response.json()["errors"]] == [field], response.json()
    nothing_written(customer, 1, {item: 10})


@pytest.mark.django_db
def test_a_saved_pin_that_no_longer_fits_its_zone_is_422(client, customer, slots_zone, fast_zone):
    put_in_basket(customer, product(), 1)
    moved = make_address(customer, slots_zone)
    DeliveryZone.objects.filter(pk=slots_zone.pk).update(county="kiambu")  # zone moved county
    response = place(client, body_for(moved, slot=make_slot(slots_zone), total=250))
    assert response.status_code == 422 and response.json()["code"] == "address_outside_zone"
    store(fast_radius_km=5)
    far = make_address(customer, fast_zone, latitude=Decimal("-1.400000"))  # ~13 km out
    response = place(client, body_for(far, total=300, timing="pay_on_delivery"))
    assert response.status_code == 422 and response.json()["code"] == "address_outside_zone"


@pytest.mark.django_db
def test_409_precedence_and_totals(client, customer, slots_zone):
    """One problem per answer, in order: zone, payment option, stock, slot, price.
    Every 409 carries totals at the requested quantities."""
    store(low_stock_threshold=5)  # stock 1 is "low": the catalogue shows exact numbers
    tomatoes = product(stock=1, price=120)
    put_in_basket(customer, tomatoes, 3)  # out of stock
    address = make_address(customer, slots_zone)
    slot = make_slot(slots_zone, capacity=1)
    make_order(
        UserFactory(),
        zone=slots_zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
    )  # slot full
    body = body_for(address, slot=slot, total=1)  # wrong total
    requested = {
        "subtotal_kes": 360,
        "kit_savings_kes": 0,
        "delivery_fee_kes": 150,
        "total_kes": 510,
    }

    DeliveryZone.objects.filter(pk=slots_zone.pk).update(is_active=False)
    store(allow_pay_now=False)
    answer = place(client, body).json()
    assert answer["code"] == "zone_unavailable"
    assert answer["totals"] == {**requested, "delivery_fee_kes": None, "total_kes": None}

    DeliveryZone.objects.filter(pk=slots_zone.pk).update(is_active=True)
    answer = place(client, body).json()
    assert (answer["code"], answer["totals"]) == ("payment_timing_unavailable", requested)

    store(allow_pay_now=True)
    answer = place(client, body).json()
    assert (answer["code"], answer["totals"]) == ("out_of_stock", requested)
    assert answer["lines"] == [
        {
            "line_id": str(BasketLine.objects.get(basket__user=customer).public_id),
            "kind": "product",
            "slug": tomatoes.slug,
            "name_en": tomatoes.name_en,
            "name_sw": tomatoes.name_sw,
            "requested_quantity": 3,
            "available_quantity": 1,  # low stock: the catalogue shows exact numbers
        }
    ]

    StockLevel.objects.filter(product=tomatoes).update(quantity_available=10)
    answer = place(client, body).json()
    assert (answer["code"], answer["totals"]) == ("slot_full", requested)

    free_slot = make_slot(slots_zone, starts_in=timedelta(days=2))
    answer = place(client, body_for(address, slot=free_slot, total=509)).json()
    assert (answer["code"], answer["totals"]) == ("price_changed", requested)
    answer = place(client, body_for(address, slot=free_slot, total=511)).json()
    assert answer["code"] == "price_changed"  # higher is refused too
    nothing_written(customer, 1, {tomatoes: 10})
    assert place(client, body_for(address, slot=free_slot, total=510)).status_code == 201


@pytest.mark.django_db
@pytest.mark.parametrize("problem", ["past_cutoff", "removed"])
def test_a_slot_past_its_cutoff_or_switched_off_is_unavailable(
    client, customer, slots_zone, problem
):
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    if problem == "past_cutoff":
        slot = make_slot(slots_zone, starts_in=timedelta(hours=1))  # cut-off 1 hour ago
    else:
        slot = make_slot(slots_zone, is_active=False)
    response = place(client, body_for(address, slot=slot, total=250))
    assert response.status_code == 409 and response.json()["code"] == "slot_unavailable"


@pytest.mark.django_db
def test_a_line_is_never_shrunk_and_earlier_lines_use_stock_first(client, customer, slots_zone):
    store(low_stock_threshold=2)
    meal_kit, (rice, beans) = kit(parts=((2, 5), (1, 50)))
    StockLevel.objects.filter(product=rice).update(quantity_available=5, low_stock_threshold=None)
    put_in_basket(customer, rice, 2, minutes_ago=10)  # earlier line: rice 2 of 5
    put_in_basket(customer, meal_kit, 2, minutes_ago=5)  # needs 4 rice: only 3 left
    other = product(stock=500, price=10)
    put_in_basket(customer, other, 1)
    address = make_address(customer, slots_zone)
    answer = place(client, body_for(address, slot=make_slot(slots_zone), total=1)).json()
    assert answer["code"] == "out_of_stock"
    (line,) = answer["lines"]
    assert (line["kind"], line["requested_quantity"]) == ("meal_kit", 2)
    # Rice stock (5) is above the store's low-stock number: no exact figure.
    assert line["available_quantity"] is None
    nothing_written(customer, 3, {rice: 5, beans: 50, other: 500})


@pytest.mark.django_db
def test_an_item_no_longer_on_sale_is_out_of_stock_with_zero(client, customer, slots_zone):
    hidden = product(stock=10, is_active=False)
    put_in_basket(customer, hidden, 1)
    address = make_address(customer, slots_zone)
    answer = place(client, body_for(address, slot=make_slot(slots_zone), total=250)).json()
    assert answer["code"] == "out_of_stock" and answer["lines"][0]["available_quantity"] == 0


@pytest.mark.django_db
def test_missing_stock_row_counts_as_none(client, customer, slots_zone):
    item = product(stock=3)
    StockLevel.objects.filter(product=item).delete()
    put_in_basket(customer, item, 1)
    address = make_address(customer, slots_zone)
    answer = place(client, body_for(address, slot=make_slot(slots_zone), total=250)).json()
    assert answer["code"] == "out_of_stock"
    assert not StockLevel.objects.filter(product=item).exists()  # never created here


# --- Holds that ended free their stock and slot places -------------------------------------


@pytest.mark.django_db
def test_lazy_expiry_returns_an_overdue_hold_before_placing(client, customer, slots_zone):
    """The last unit is held by someone's unpaid order whose time ran out: placing
    expires that order first (before any lock) and then gets the unit."""
    last = product(stock=1)
    from django.db import transaction

    from apps.inventory import services as stock_services

    overdue = make_order(
        UserFactory(),
        payment_timing="pay_now",
        status="awaiting_payment",
        reserved_until=timezone.now() - timedelta(minutes=1),
    )
    with transaction.atomic():
        reservation = OrderReservation.objects.create(order=overdue, product=last, quantity=1)
        stock_services.take_for_reservation(
            reservation, stock_services.lock_levels([last.pk])[last.pk]
        )
    assert available(last) == 0
    put_in_basket(customer, last, 1)
    address = make_address(customer, slots_zone)
    response = place(client, body_for(address, slot=make_slot(slots_zone), total=250))
    assert response.status_code == 201, response.json()
    overdue.refresh_from_db()
    assert overdue.status == "expired" and overdue.events.get().source == "api"
    assert available(last) == 0  # returned by expiry, then taken by the new order


@pytest.mark.django_db
def test_an_overdue_unpaid_order_does_not_fill_a_slot(client, customer, slots_zone):
    slot = make_slot(slots_zone, capacity=1)
    make_order(
        UserFactory(),
        zone=slots_zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
        payment_timing="pay_now",
        status="awaiting_payment",
        reserved_until=timezone.now() - timedelta(seconds=1),
    )
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    response = place(client, body_for(address, slot=slot, total=250))
    assert response.status_code == 201, response.json()


# --- Parallel identical requests ------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_identical_requests_in_parallel_give_one_order_and_one_replay():
    customer = UserFactory()
    zone = DeliveryZoneFactory(slug="kilimani-p", county="nairobi", mode="slots")
    item = product(stock=5)
    put_in_basket(customer, item, 2)
    address = make_address(customer, zone)
    body = body_for(address, slot=make_slot(zone), total=350)
    key = str(uuid.uuid4())
    barrier = threading.Barrier(2)
    results: list = [None, None]

    def send(index):
        try:
            c = Client()
            c.force_login(customer)
            barrier.wait(timeout=10)
            response = place(c, body, key)
            results[index] = (response.status_code, response.json().get("reference"))
        finally:
            connections.close_all()

    threads = [threading.Thread(target=send, args=(i,)) for i in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    statuses = sorted(status for status, _ in results)
    assert statuses == [200, 201], results  # never 409 or basket_empty
    assert results[0][1] == results[1][1]
    assert Order.objects.count() == 1 and available(item) == 3


# --- M5 review follow-ups --------------------------------------------------------------------


@pytest.mark.django_db
def test_pay_on_delivery_switched_off_is_409(client, customer, slots_zone):
    store(allow_pay_on_delivery=False)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    answer = place(
        client, body_for(address, slot=make_slot(slots_zone), total=250, timing="pay_on_delivery")
    ).json()
    assert answer["code"] == "payment_timing_unavailable"


@pytest.mark.django_db
def test_a_slot_both_past_its_cutoff_and_full_answers_slot_unavailable(
    client, customer, slots_zone
):
    slot = make_slot(slots_zone, starts_in=timedelta(hours=1), capacity=1)  # cut-off passed
    make_order(
        UserFactory(),
        zone=slots_zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
    )
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    answer = place(client, body_for(address, slot=slot, total=250)).json()
    assert answer["code"] == "slot_unavailable"


@pytest.mark.django_db
def test_a_slot_removed_while_placing_is_slot_unavailable_not_500(client, customer, slots_zone):
    from apps.delivery.models import DeliverySlot

    slot = make_slot(slots_zone)
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    real = placement._slot_problem

    def removed_first(found, now):
        DeliverySlot.objects.filter(pk=found.pk).delete()  # staff deleted it meanwhile
        return real(found, now)

    with mock.patch.object(placement, "_slot_problem", side_effect=removed_first):
        response = place(client, body_for(address, slot=slot, total=250))
    assert response.status_code == 409 and response.json()["code"] == "slot_unavailable"


@pytest.mark.django_db
def test_the_slot_date_is_the_nairobi_date(client, customer, slots_zone):
    """22:30 UTC is 01:30 the next day in Nairobi: the slot's date is that next day."""
    from datetime import UTC, datetime

    tomorrow = (timezone.now() + timedelta(days=2)).date()
    starts = datetime(tomorrow.year, tomorrow.month, tomorrow.day, 22, 30, tzinfo=UTC)
    slot = make_slot(
        slots_zone,
        starts_at=starts,
        ends_at=starts + timedelta(hours=2),
        cutoff_at=starts - timedelta(hours=2),
    )
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    data = place(client, body_for(address, slot=slot, total=250)).json()
    assert data["delivery"]["slot"]["date"] == (tomorrow + timedelta(days=1)).isoformat()
    assert data["delivery"]["slot"]["starts_at"].startswith(
        f"{(tomorrow + timedelta(days=1)).isoformat()}T01:30:00"
    )


@pytest.mark.django_db
def test_exact_numbers_for_sold_out_and_low_kits(client, customer, slots_zone):
    store(low_stock_threshold=3)
    sold_out = product(stock=0)
    meal_kit, (part_a, part_b) = kit(parts=((1, 2), (1, 3)))  # both parts low
    put_in_basket(customer, sold_out, 1, minutes_ago=5)
    put_in_basket(customer, meal_kit, 4)
    address = make_address(customer, slots_zone)
    answer = place(client, body_for(address, slot=make_slot(slots_zone), total=1)).json()
    assert answer["code"] == "out_of_stock"
    assert [(line["kind"], line["available_quantity"]) for line in answer["lines"]] == [
        ("product", 0),  # sold out: the catalogue says so exactly
        ("meal_kit", 2),  # every part low: exact
    ]


@pytest.mark.django_db
def test_a_kit_with_a_part_no_longer_on_sale_is_out_of_stock(client, customer, slots_zone):
    meal_kit, (part_a, _part_b) = kit()
    type(part_a).objects.filter(pk=part_a.pk).update(is_active=False)
    put_in_basket(customer, meal_kit, 1)
    address = make_address(customer, slots_zone)
    answer = place(client, body_for(address, slot=make_slot(slots_zone), total=400)).json()
    assert answer["code"] == "out_of_stock" and answer["lines"][0]["available_quantity"] == 0


@pytest.mark.django_db
def test_a_replay_works_even_with_no_basket_row_left(client, customer, slots_zone):
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    body = body_for(address, slot=make_slot(slots_zone), total=250)
    key = str(uuid.uuid4())
    first = place(client, body, key)
    Basket.objects.filter(user=customer).delete()
    second = place(client, body, key)
    assert (first.status_code, second.status_code) == (201, 200)
    assert second.json()["reference"] == first.json()["reference"]


@pytest.mark.django_db
def test_the_placement_event_time_is_the_order_time(client, customer, slots_zone):
    put_in_basket(customer, product(), 1)
    address = make_address(customer, slots_zone)
    data = place(client, body_for(address, slot=make_slot(slots_zone), total=250)).json()
    assert data["history"][0]["changed_at"] == data["placed_at"]


@pytest.mark.django_db(transaction=True)
def test_lazy_expiry_runs_outside_any_transaction():
    """Plan: lazy expiry runs before the placement transaction, in its own short
    transactions, so it never waits for an order lock while holding stock."""
    from django.db import connection

    from apps.orders import services

    customer = UserFactory()
    zone = DeliveryZoneFactory(slug="lazy", county="nairobi", mode="slots")
    put_in_basket(customer, product(), 1)
    address = make_address(customer, zone)
    seen = []
    real = services.expire_overdue

    def record(**kwargs):
        seen.append(connection.in_atomic_block)
        return real(**kwargs)

    c = Client()
    c.force_login(customer)
    with mock.patch.object(services, "expire_overdue", side_effect=record):
        response = place(c, body_for(address, slot=make_slot(zone), total=250))
    assert response.status_code == 201, response.json()
    assert seen == [False]


def _parallel(calls):
    barrier = threading.Barrier(len(calls))
    results: list = [None] * len(calls)
    errors: list = []

    def run(index, call):
        try:
            barrier.wait(timeout=10)
            response = call()
            results[index] = (response.status_code, response.json().get("code"))
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run, args=(i, c)) for i, c in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not [t for t in threads if t.is_alive()], "a request did not finish"  # QA L6
    if errors:
        raise errors[0]
    return results


@pytest.mark.django_db(transaction=True)
def test_one_customer_two_different_keys_in_parallel_gives_one_order_and_basket_empty():
    customer = UserFactory()
    zone = DeliveryZoneFactory(slug="two-keys", county="nairobi", mode="slots")
    put_in_basket(customer, product(stock=5), 1)
    address = make_address(customer, zone)
    body = body_for(address, slot=make_slot(zone), total=250)

    def send():
        c = Client()
        c.force_login(customer)
        return place(c, body)  # a new key each time

    results = _parallel([send, send])
    assert sorted(results) == [(201, None), (400, "basket_empty")], results
    assert Order.objects.count() == 1


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("run", range(1, 4))
def test_baskets_in_opposite_order_never_deadlock(run):
    """A's basket lists p1 then p2, B's lists p2 then p1: stock rows are locked in
    product-id order, so both finish (no deadlock, no 500)."""
    zone = DeliveryZoneFactory(slug=f"opposite-{run}", county="nairobi", mode="slots")
    slot = make_slot(zone, capacity=10)
    p1, p2 = product(stock=10), product(stock=10)
    calls = []
    for first, second in ((p1, p2), (p2, p1)) * 3:
        customer = UserFactory()
        put_in_basket(customer, first, 1, minutes_ago=5)
        put_in_basket(customer, second, 1)
        address = make_address(customer, zone)
        body = body_for(address, slot=slot, total=350)

        def send(customer=customer, body=body):
            c = Client()
            c.force_login(customer)
            return place(c, body)

        calls.append(send)
    results = _parallel(calls)
    assert results == [(201, None)] * 6, results
    assert (available(p1), available(p2)) == (4, 4)

"""Delivery quote and slots (contract v0.4.0 C-5, C-6)."""

from datetime import timedelta
from decimal import Decimal

import pytest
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
from apps.delivery.geo import FakeGeoService, GeoUnavailable
from apps.delivery.models import DeliveryZone
from apps.inventory.models import StockLevel
from apps.orders.models import Order
from apps.orders.tests.factories import make_address, make_order, make_slot
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db

QUOTE = "/api/v1/delivery/quote"
SLOTS = "/api/v1/delivery/slots"


class SlowRoutes(FakeGeoService):
    def eta_minutes(self, origin, destination):
        return 120


class DownRoutes(FakeGeoService):
    def eta_minutes(self, origin, destination):
        raise GeoUnavailable("down")


@pytest.fixture
def customer():
    return UserFactory()


@pytest.fixture
def client(customer):
    c = Client()
    c.force_login(customer)
    return c


def product(price=100, stock=10):
    item = ProductFactory(price_kes=price)
    StockLevel.objects.update_or_create(product=item, defaults={"quantity_available": stock})
    return item


def basket_with(customer, *lines):
    basket, _ = Basket.objects.get_or_create(user=customer)
    for item, quantity in lines:
        key = "product" if hasattr(item, "category_id") else "meal_kit"
        BasketLine.objects.create(
            basket=basket, quantity=quantity, price_seen_kes=item.price_kes, **{key: item}
        )
    return basket


def _quote(client, address):
    return client.post(QUOTE, {"address": str(address.public_id)}, content_type="application/json")


# --- Quote ---------------------------------------------------------------------------


def test_quote_for_a_slot_zone(client, customer):
    zone = DeliveryZoneFactory(mode="slots", fee_kes=150, free_delivery_threshold_kes=2000)
    slot = make_slot(zone)
    address = make_address(customer, zone)
    basket_with(customer, (product(price=450), 3))
    body = _quote(client, address).json()
    assert body["mode"] == "slots" and body["zone"]["slug"] == zone.slug
    assert body["basket_subtotal_kes"] == 1350
    assert (body["base_fee_kes"], body["delivery_fee_kes"], body["total_kes"]) == (150, 150, 1500)
    assert body["free_delivery_threshold_kes"] == 2000
    assert body["eta_min_minutes"] is None and body["has_stock_problems"] is False
    assert [s["id"] for s in body["slots"]] == [str(slot.public_id)]


@pytest.mark.parametrize(("subtotal_items", "fee"), [(19, 150), (20, 0)])
def test_free_delivery_at_exactly_the_threshold(client, customer, subtotal_items, fee):
    zone = DeliveryZoneFactory(mode="slots", fee_kes=150, free_delivery_threshold_kes=2000)
    address = make_address(customer, zone)
    basket_with(customer, (product(price=100, stock=50), subtotal_items))
    body = _quote(client, address).json()
    assert body["delivery_fee_kes"] == fee
    assert body["total_kes"] == subtotal_items * 100 + fee


def test_quote_counts_requested_quantities_and_flags_stock_problems(client, customer):
    """CD-8: the same rule as placing the order; the flag sends the customer back."""
    zone = DeliveryZoneFactory(mode="slots", fee_kes=100, free_delivery_threshold_kes=None)
    address = make_address(customer, zone)
    basket_with(customer, (product(price=200, stock=2), 5))
    body = _quote(client, address).json()
    assert body["basket_subtotal_kes"] == 1000  # 5 × 200, not the 2 in stock
    assert body["has_stock_problems"] is True
    assert body["total_kes"] == 1100


def test_quote_includes_kits_at_their_own_price(client, customer):
    zone = DeliveryZoneFactory(mode="slots", fee_kes=0, free_delivery_threshold_kes=None)
    address = make_address(customer, zone)
    kit = MealKitFactory(price_kes=300)
    MealKitItemFactory(meal_kit=kit, product=product(price=200), quantity=2)  # 400 separately
    basket_with(customer, (kit, 2))
    body = _quote(client, address).json()
    assert body["basket_subtotal_kes"] == 600 and body["total_kes"] == 600


def test_quote_needs_a_basket_with_lines(client, customer):
    address = make_address(customer, DeliveryZoneFactory())
    response = _quote(client, address)
    assert response.status_code == 400 and response.json()["code"] == "basket_empty"


def test_quote_for_another_customers_address_is_a_field_error(client, customer):
    theirs = make_address(UserFactory(), DeliveryZoneFactory())
    basket_with(customer, (product(), 1))
    response = _quote(client, theirs)
    assert response.status_code == 422
    assert [e["field"] for e in response.json()["errors"]] == ["address"]


def test_quote_for_an_inactive_zone(client, customer):
    zone = DeliveryZoneFactory()
    address = make_address(customer, zone)
    basket_with(customer, (product(), 1))
    DeliveryZone.objects.filter(pk=zone.pk).update(is_active=False)
    response = _quote(client, address)
    assert response.status_code == 409 and response.json()["code"] == "zone_unavailable"


@pytest.fixture
def fast(customer):
    zone = DeliveryZoneFactory(mode="fast", eta_min_minutes=45, eta_max_minutes=90)
    basket_with(customer, (product(), 1))
    return make_address(customer, zone)


def _dispatch():
    StoreSettings.objects.filter(pk=StoreSettings.current().pk).update(
        dispatch_latitude=Decimal("-1.286389"), dispatch_longitude=Decimal("36.817223")
    )


def test_fast_quote_uses_the_zone_estimate_when_the_drive_is_shorter(client, fast):
    _dispatch()  # fake Routes: about 7 minutes from central Nairobi to Kilimani
    body = _quote(client, fast).json()
    assert (body["eta_min_minutes"], body["eta_max_minutes"]) == (45, 90)
    assert body["slots"] == []


def test_fast_quote_raises_the_estimate_for_a_long_drive(client, fast, settings):
    _dispatch()
    settings.GEO_BACKEND = "apps.delivery.tests.test_quote_and_slots.SlowRoutes"
    body = _quote(client, fast).json()
    assert (body["eta_min_minutes"], body["eta_max_minutes"]) == (120, 120)


def test_fast_quote_falls_back_when_routes_is_down(client, fast, settings):
    _dispatch()
    settings.GEO_BACKEND = "apps.delivery.tests.test_quote_and_slots.DownRoutes"
    response = _quote(client, fast)
    assert response.status_code == 200
    assert (response.json()["eta_min_minutes"], response.json()["eta_max_minutes"]) == (45, 90)


# --- Slots ---------------------------------------------------------------------------


@pytest.fixture
def zone():
    return DeliveryZoneFactory(slug="westlands", mode="slots")


def _slots(client, zone_slug="westlands"):
    return client.get(SLOTS, {"zone": zone_slug})


def _pay_now(customer, slot, **overrides):
    values = {
        "status": "awaiting_payment",
        "payment_timing": "pay_now",
        "reserved_until": timezone.now() + timedelta(minutes=30),
    }
    values.update(overrides)
    return make_order(
        customer,
        zone=slot.zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
        **values,
    )


def test_slots_show_availability_never_capacity(client, zone):
    make_slot(zone, capacity=3)
    (slot,) = _slots(client).json()
    assert set(slot) == {"id", "date", "starts_at", "ends_at", "cutoff_at", "is_available"}
    assert slot["is_available"] is True
    assert slot["starts_at"].endswith("+03:00")


def test_slots_cover_the_next_7_days_of_active_slots_in_order(client, zone):
    later = make_slot(zone, starts_in=timedelta(days=3))
    sooner = make_slot(zone, starts_in=timedelta(hours=5))
    make_slot(zone, starts_in=timedelta(days=8))  # beyond 7 days
    make_slot(zone, starts_in=timedelta(days=2), is_active=False)
    make_slot(DeliveryZoneFactory(mode="slots"), starts_in=timedelta(days=1))  # another zone
    ids = [s["id"] for s in _slots(client).json()]
    assert ids == [str(sooner.public_id), str(later.public_id)]


def test_a_slot_past_its_cutoff_is_not_available(client, zone):
    make_slot(zone, starts_in=timedelta(hours=1), cutoff_at=timezone.now() - timedelta(minutes=1))
    assert _slots(client).json()[0]["is_available"] is False


def test_full_counts_only_active_orders(client, zone, customer):
    slot = make_slot(zone, capacity=2)
    _pay_now(customer, slot)  # holding
    _pay_now(
        customer, slot, status="cancelled", payment_timing="pay_on_delivery", reserved_until=None
    )
    _pay_now(customer, slot, status="expired")
    # Overdue unpaid: no longer uses a place, even before it is expired (plan §5.2).
    _pay_now(customer, slot, reserved_until=timezone.now() - timedelta(seconds=1))
    assert _slots(client).json()[0]["is_available"] is True
    make_order(
        customer,
        zone=zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
        status=Order.Status.CONFIRMED,
    )
    assert _slots(client).json()[0]["is_available"] is False


def test_a_fast_zone_has_no_slots(client):
    DeliveryZoneFactory(slug="fast-one", mode="fast", eta_min_minutes=30, eta_max_minutes=60)
    assert _slots(client, "fast-one").json() == []


@pytest.mark.parametrize("query", [{}, {"zone": "nowhere"}, {"zone": ""}])
def test_slots_need_an_active_zone(client, query):
    response = client.get(SLOTS, query)
    assert response.status_code == 422


def test_slots_of_an_inactive_zone_are_refused(client, zone):
    DeliveryZone.objects.filter(pk=zone.pk).update(is_active=False)
    assert _slots(client).status_code == 422

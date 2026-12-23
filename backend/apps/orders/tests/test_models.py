"""Database rules of the Phase 6 models (plan §5.1–5.4): checks, unique rules and
the append-only history. Each test writes past the ORM's own validation, as a
bug or raw SQL would, and expects PostgreSQL to refuse."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.db import IntegrityError, InternalError, connection, transaction
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import DeliveryZoneFactory, ProductFactory
from apps.delivery.models import Address, DeliverySlot, DeliveryZone
from apps.inventory.models import StockMovement
from apps.orders.models import (
    REFERENCE_REGEX,
    OrderLine,
    OrderReservation,
    OrderStatusEvent,
    new_reference,
)

from .factories import make_address, make_order, make_slot

pytestmark = pytest.mark.django_db


def _refused(fn):
    with pytest.raises((IntegrityError, InternalError)), transaction.atomic():
        fn()


# --- References (A-7) ------------------------------------------------------------


def test_references_are_sf_plus_8_unambiguous_characters():
    import re

    refs = {new_reference() for _ in range(500)}
    assert len(refs) == 500
    assert all(re.fullmatch(REFERENCE_REGEX, r) for r in refs)
    assert not any(ch in r[3:] for r in refs for ch in "ILOU")


def test_reference_is_unique_and_checked():
    order = make_order(UserFactory())
    _refused(lambda: make_order(UserFactory(), reference=order.reference))
    _refused(lambda: make_order(UserFactory(), reference="SF-1234567I"))
    _refused(lambda: make_order(UserFactory(), reference="sf-12345678"))


def test_one_idempotency_key_per_customer():
    customer = UserFactory()
    order = make_order(customer)
    _refused(lambda: make_order(customer, idempotency_key=order.idempotency_key))
    make_order(UserFactory(), idempotency_key=order.idempotency_key)  # another customer: fine


# --- Order checks ------------------------------------------------------------------


def test_pay_now_needs_a_hold_end_and_pay_on_delivery_has_none():
    customer = UserFactory()
    _refused(
        lambda: make_order(
            customer,
            payment_timing="pay_now",
            status="awaiting_payment",
            reserved_until=None,
        )
    )
    _refused(lambda: make_order(customer, reserved_until=timezone.now()))
    make_order(
        customer,
        payment_timing="pay_now",
        status="awaiting_payment",
        reserved_until=timezone.now() + timedelta(minutes=30),
    )


def test_only_pay_now_orders_await_payment():
    _refused(lambda: make_order(UserFactory(), status="awaiting_payment"))


def test_only_pay_now_orders_expire():
    _refused(lambda: make_order(UserFactory(), status="expired"))
    make_order(
        UserFactory(),
        payment_timing="pay_now",
        status="expired",
        reserved_until=timezone.now(),
    )


@pytest.mark.parametrize(
    ("latitude", "longitude"),
    [(Decimal("90.000001"), Decimal("36")), (Decimal("-1"), Decimal("-180.000001"))],
)
def test_order_pin_must_be_on_the_globe(latitude, longitude):
    _refused(lambda: make_order(UserFactory(), latitude=latitude, longitude=longitude))


@pytest.mark.parametrize("bad", ["paid", "", "CONFIRMED"])
def test_status_must_be_known(bad):
    _refused(lambda: make_order(UserFactory(), status=bad))


def test_slot_matches_delivery_mode():
    customer = UserFactory()
    slot = make_slot()
    _refused(lambda: make_order(customer, delivery_mode="slots"))  # slot missing
    _refused(
        lambda: make_order(
            customer, slot=slot, slot_starts_at=slot.starts_at, slot_ends_at=slot.ends_at
        )
    )
    make_order(
        customer,
        zone=slot.zone,
        delivery_mode="slots",
        slot=slot,
        slot_starts_at=slot.starts_at,
        slot_ends_at=slot.ends_at,
    )


def test_total_must_add_up():
    _refused(lambda: make_order(UserFactory(), total_kes=1149))


# --- Lines ---------------------------------------------------------------------------


def _line(order, **overrides):
    product = ProductFactory()
    values = {
        "order": order,
        "position": 0,
        "kind": "product",
        "product": product,
        "slug": product.slug,
        "name_en": product.name_en,
        "unit_price_kes": 100,
        "quantity": 2,
        "line_total_kes": 200,
    }
    values.update(overrides)
    return OrderLine.objects.create(**values)


def test_order_line_rules():
    order = make_order(UserFactory())
    _line(order)
    _refused(lambda: _line(order, position=0))  # same position
    _refused(lambda: _line(order, position=1, line_total_kes=199))
    _refused(lambda: _line(order, position=1, quantity=100, line_total_kes=10000))
    _refused(lambda: _line(order, position=1, quantity=0, line_total_kes=0))
    _refused(lambda: _line(order, position=1, kind="meal_kit"))  # kind without its item


# --- Reservations and stock movements (A-2) ----------------------------------------


def _reservation(**overrides):
    values = {"order": make_order(UserFactory()), "product": ProductFactory(), "quantity": 2}
    values.update(overrides)
    return OrderReservation.objects.create(**values)


def _movement(product, reason, reservation=None, change=-1):
    return StockMovement.objects.create(
        product=product, change=change, quantity_after=5, reason=reason, reservation=reservation
    )


def test_a_reservation_is_released_or_consumed_never_both():
    reservation = _reservation()
    now = timezone.now()
    _refused(
        lambda: OrderReservation.objects.filter(pk=reservation.pk).update(
            released_at=now, consumed_at=now
        )
    )


def test_one_reservation_per_product_per_order():
    reservation = _reservation()
    _refused(lambda: _reservation(order=reservation.order, product=reservation.product))


@pytest.mark.parametrize("second", ["order_cancelled", "order_expired"])
def test_the_database_refuses_a_second_release_movement(second):
    """Plan §5.2 test: even written directly, stock comes back once."""
    reservation = _reservation()
    _movement(reservation.product, "order_expired", reservation, change=2)
    _refused(lambda: _movement(reservation.product, second, reservation, change=2))


def test_the_database_refuses_a_second_reserve_movement():
    reservation = _reservation()
    _movement(reservation.product, "order_reserved", reservation, change=-2)
    _refused(lambda: _movement(reservation.product, "order_reserved", reservation, change=-2))


@pytest.mark.parametrize(
    ("reason", "wrong_change"),
    [("order_reserved", 2), ("order_cancelled", -2), ("order_expired", -2)],
)
def test_order_movement_sign_matches_its_reason(reason, wrong_change):
    """DB review M3: a reversed sign would take stock twice instead of returning it."""
    reservation = _reservation()
    _refused(lambda: _movement(reservation.product, reason, reservation, change=wrong_change))
    _movement(reservation.product, reason, reservation, change=-wrong_change)


def test_order_movements_name_their_reservation_and_others_do_not():
    reservation = _reservation()
    _refused(lambda: _movement(reservation.product, "order_reserved", None))
    _refused(lambda: _movement(reservation.product, "daily_set", reservation, change=3))
    _movement(reservation.product, "daily_set", None, change=3)


# --- Status history (A-5) ----------------------------------------------------------


def _event(order, **overrides):
    values = {
        "order": order,
        "from_status": "",
        "to_status": "confirmed",
        "actor_kind": "customer",
        "actor": order.customer,
        "source": "api",
    }
    values.update(overrides)
    return OrderStatusEvent.objects.create(**values)


def test_status_history_is_append_only():
    event = _event(make_order(UserFactory()))
    assert event.pk and OrderStatusEvent.objects.get(pk=event.pk).changed_at is not None
    _refused(lambda: OrderStatusEvent.objects.filter(pk=event.pk).update(note="edited"))
    _refused(lambda: OrderStatusEvent.objects.filter(pk=event.pk).delete())
    with connection.cursor() as cursor:
        _refused(lambda: cursor.execute("DELETE FROM orders_orderstatusevent"))


def test_status_event_rules():
    order = make_order(UserFactory())
    _refused(lambda: _event(order, actor_kind="system"))  # system with a user
    _refused(lambda: _event(order, actor_kind="staff", actor=None))
    _refused(lambda: _event(order, to_status="cancelled", from_status="confirmed"))  # no reason
    _refused(lambda: _event(order, source="email"))
    _event(
        order,
        to_status="expired",
        from_status="awaiting_payment",
        actor_kind="system",
        actor=None,
        source="command",
        reason="hold_ended",
    )


@pytest.mark.parametrize(
    ("from_status", "to_status"),
    [
        ("", "preparing"),  # placement lands only in awaiting_payment or confirmed
        ("", "paid"),
        ("shipped", "confirmed"),
        ("confirmed", "confirmed"),  # not a change
    ],
)
def test_status_event_statuses_are_checked(from_status, to_status):
    order = make_order(UserFactory())
    _refused(lambda: _event(order, from_status=from_status, to_status=to_status))


def test_status_history_reads_in_write_order():
    order = make_order(UserFactory())
    first = _event(order)
    second = _event(order, from_status="confirmed", to_status="preparing")
    assert list(order.events.all()) == [first, second]


# --- Addresses and slots -------------------------------------------------------------


def test_address_rules():
    customer = UserFactory()
    _refused(lambda: make_address(customer, address_text=""))
    _refused(lambda: make_address(customer, latitude=Decimal("91")))
    _refused(lambda: make_address(customer, longitude=Decimal("-181")))
    _refused(lambda: make_address(customer, county="mombasa"))
    address = make_address(customer)
    assert Address.objects.get(pk=address.pk).public_id


def test_slot_rules():
    zone = DeliveryZoneFactory(mode=DeliveryZone.Mode.SLOTS)
    slot = make_slot(zone)
    _refused(  # same start in that zone
        lambda: make_slot(
            zone,
            starts_at=slot.starts_at,
            ends_at=slot.ends_at,
            cutoff_at=slot.cutoff_at,
        )
    )
    _refused(lambda: make_slot(zone, starts_in=timedelta(days=2), ends_at=timezone.now()))
    _refused(
        lambda: make_slot(
            zone, starts_in=timedelta(days=3), cutoff_at=timezone.now() + timedelta(days=4)
        )
    )
    _refused(lambda: make_slot(zone, starts_in=timedelta(days=5), capacity=0))
    assert DeliverySlot.objects.filter(pk=slot.pk).exists()

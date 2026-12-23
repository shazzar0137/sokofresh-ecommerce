"""Race for the last item: the Phase 6 exit criterion (plan §5.3).

Many customers press Place order for the last unit at the same moment. Exactly
one order reserves it; the others get 409 ``out_of_stock``; stock never goes
below 0 and its history adds up.

How the test makes the race real (plan §5.3):

- PostgreSQL, ``django_db(transaction=True)``: every request commits for real.
- One thread per customer, each with its own database connection (closed when
  the thread ends), released together by a barrier, through the full request
  stack with CSRF checks on.
- **Proof that the requests meet at the lock:** inside the test only,
  ``stock.lock_levels`` is wrapped. The first request to get the stock-row
  lock is held there until every other request has entered the same call and
  PostgreSQL shows them waiting for a lock. Only then is it let go. This is
  synchronisation by events, not by sleeping; ``pg_stat_activity`` is read as
  supporting evidence only.
- **Negative control (deterministic):** the same race with the stock lock
  removed (a plain read) and every request paused just after it read the stock
  until all have read it. Every request then sees stock 1, so the control finds
  more than one winner **on every run**, proving the test catches an unsafe
  version.

``RACE_RUNS`` (default 20) sets how many times the main race runs; pytest's
output shows the real count.
"""

import logging
import os
import threading
import uuid
from datetime import timedelta
from unittest import mock

import pytest
from django.db import connection, connections
from django.db.models import QuerySet
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.basket.models import Basket, BasketLine
from apps.catalogue.tests.factories import (
    DeliveryZoneFactory,
    MealKitFactory,
    MealKitItemFactory,
    ProductFactory,
)
from apps.inventory import services as stock
from apps.inventory.models import StockLevel, StockMovement
from apps.orders import placement
from apps.orders.models import Order

from .factories import make_address, make_slot

ORDERS = "/api/v1/orders"
logger = logging.getLogger(__name__)
CUSTOMERS = 10
RACE_RUNS = int(os.environ.get("RACE_RUNS", "20"))
TIMEOUT = 30


# --- Setting up customers ---------------------------------------------------------------


class Shopper:
    """A signed-in customer with a CSRF-checking client, a basket and a body."""

    def __init__(self, zone, slot, items, *, total):
        self.user = UserFactory()
        basket = Basket.objects.create(user=self.user)
        for item, quantity in items:
            is_kit = not hasattr(item, "category_id")
            BasketLine.objects.create(
                basket=basket,
                product=None if is_kit else item,
                meal_kit=item if is_kit else None,
                quantity=quantity,
                price_seen_kes=item.price_kes,
            )
        address = make_address(self.user, zone)
        self.body = {
            "address": str(address.public_id),
            "payment_timing": "pay_now",
            "slot": str(slot.public_id),
            "expected_total_kes": total,
        }
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.user)
        self.client.get("/_allauth/browser/v1/config")
        self.token = self.client.cookies["csrftoken"].value

    def place(self, key=None):
        return self.client.post(
            ORDERS,
            self.body,
            content_type="application/json",
            headers={"X-CSRFToken": self.token, "Idempotency-Key": key or str(uuid.uuid4())},
        )


def _last_unit(price=100):
    item = ProductFactory(price_kes=price)
    stock.ensure_stock_level(item)
    stock.set_stock(item, 1)  # a real movement starts the history
    return item


def _shop(zone_slug):
    zone = DeliveryZoneFactory(slug=zone_slug, county="nairobi", mode="slots", fee_kes=150)
    slot = make_slot(zone, starts_in=timedelta(days=1), capacity=100)
    return zone, slot


# --- Running requests together ----------------------------------------------------------


def _together(calls):
    """Run each call in its own thread (own DB connection), released together.
    Returns (status, code) per call, in order."""
    barrier = threading.Barrier(len(calls))
    results: list = [None] * len(calls)
    errors: list[BaseException] = []

    def run(index, call):
        try:
            barrier.wait(timeout=TIMEOUT)
            response = call()
            body = response.json()
            results[index] = (response.status_code, body.get("code"), body.get("reference"))
        except BaseException as exc:  # noqa: BLE001 - re-raised in the main thread
            errors.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run, args=(i, c)) for i, c in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=TIMEOUT * 2)
    assert not [t for t in threads if t.is_alive()], "a request did not finish"
    if errors:
        raise errors[0]
    return results


class MeetAtTheLock:
    """Test-only wrapper for ``stock.lock_levels`` (or another step that takes a
    row lock, given as ``real``): the first request to hold the lock waits until
    all ``expected`` requests have entered the call and the other ones are waiting
    for the lock in PostgreSQL. No sleeps decide anything."""

    def __init__(self, expected, real=None):
        self.expected = expected
        self.real = real or stock.lock_levels
        self.entered = 0
        self.holders = 0
        self.waiting_seen = 0
        self.cond = threading.Condition()

    def __call__(self, product_ids):
        with self.cond:
            self.entered += 1
            self.cond.notify_all()
        levels = self.real(product_ids)  # the lock is held from here to commit
        with self.cond:
            first = self.holders == 0
            self.holders += 1
        if first:
            with self.cond:
                assert self.cond.wait_for(lambda: self.entered == self.expected, timeout=TIMEOUT), (
                    "not every request reached the lock"
                )
            self.waiting_seen = _wait_for_lock_waiters(self.expected - 1)
        return levels


def _wait_for_lock_waiters(count) -> int:
    """Supporting evidence: poll pg_stat_activity until ``count`` backends wait
    on a lock (bounded; the number seen is reported, not asserted on timing)."""
    seen = 0
    for _ in range(400):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname = current_database() AND wait_event_type = 'Lock'"
            )
            seen = cursor.fetchone()[0]
        if seen >= count:
            return seen
        threading.Event().wait(0.025)
    return seen


# --- What must hold after a race ----------------------------------------------------------


def _history_adds_up(item) -> bool:
    movements = list(StockMovement.objects.filter(product=item).order_by("id"))
    for before, after in zip(movements, movements[1:], strict=False):
        if after.quantity_after != before.quantity_after + after.change:
            return False
    return StockLevel.objects.get(product=item).quantity_available == movements[-1].quantity_after


def _assert_one_winner(results, item):
    statuses = [(status, code) for status, code, _ref in results]
    assert statuses.count((201, None)) == 1, statuses
    assert statuses.count((409, "out_of_stock")) == len(results) - 1, statuses
    assert StockLevel.objects.get(product=item).quantity_available == 0
    assert StockMovement.objects.filter(product=item, reason="order_reserved").count() == 1
    assert Order.objects.count() == 1
    assert not Order.objects.filter(reservations__isnull=True).exists()  # none without a hold
    assert _history_adds_up(item)


# --- The exit criterion -------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("run", range(1, RACE_RUNS + 1))
def test_race_for_the_last_item_has_exactly_one_winner(run):
    item = _last_unit()
    zone, slot = _shop(f"race-{run}")
    shoppers = [Shopper(zone, slot, [(item, 1)], total=250) for _ in range(CUSTOMERS)]
    gate = MeetAtTheLock(CUSTOMERS)
    with mock.patch.object(stock, "lock_levels", side_effect=gate):
        results = _together([s.place for s in shoppers])
    assert gate.entered == CUSTOMERS and gate.holders == CUSTOMERS
    # Supporting evidence only (plan §5.3): reported, never asserted.
    logger.warning(
        "race run %d: %d of %d requests seen waiting for the stock lock",
        run,
        gate.waiting_seen,
        CUSTOMERS - 1,
    )
    _assert_one_winner(results, item)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("run", range(1, 4))
def test_negative_control_without_the_stock_lock_finds_several_winners(run):
    """Unsafe version on purpose: a plain read instead of the lock, and every
    request paused after reading stock until all have read it. The race test's
    checks must fail, on every run."""
    item = _last_unit()
    zone, slot = _shop(f"control-{run}")
    shoppers = [Shopper(zone, slot, [(item, 1)], total=250) for _ in range(CUSTOMERS)]
    all_have_read = threading.Barrier(CUSTOMERS)
    real_shortages = placement._shortages

    def unlocked_read(product_ids):
        return {
            level.product_id: level
            for level in StockLevel.objects.filter(product_id__in=sorted(set(product_ids)))
        }

    def pause_after_reading(*args, **kwargs):
        result = real_shortages(*args, **kwargs)
        all_have_read.wait(timeout=TIMEOUT)
        return result

    with (
        mock.patch.object(stock, "lock_levels", side_effect=unlocked_read),
        mock.patch.object(placement, "_shortages", side_effect=pause_after_reading),
    ):
        results = _together([s.place for s in shoppers])
    winners = [r for r in results if r[0] == 201]
    assert len(winners) > 1, results  # the unsafe version oversells, every time
    with pytest.raises(AssertionError):
        _assert_one_winner(results, item)  # and the race test's checks catch it


# --- Variations -------------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("run", range(1, 4))
def test_race_for_the_last_unit_shared_by_a_kit_and_a_loose_item(run):
    item = _last_unit()
    other = ProductFactory(price_kes=100)
    stock.ensure_stock_level(other)
    stock.set_stock(other, 500)
    meal_kit = MealKitFactory(price_kes=180)
    MealKitItemFactory(meal_kit=meal_kit, product=item, quantity=1)
    MealKitItemFactory(meal_kit=meal_kit, product=other, quantity=1)
    zone, slot = _shop(f"kit-{run}")
    shoppers = [
        Shopper(zone, slot, [(meal_kit, 1)], total=330)
        if i % 2
        else Shopper(zone, slot, [(item, 1)], total=250)
        for i in range(CUSTOMERS)
    ]
    gate = MeetAtTheLock(CUSTOMERS)
    with mock.patch.object(stock, "lock_levels", side_effect=gate):
        results = _together([s.place for s in shoppers])
    _assert_one_winner(results, item)


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("run", range(1, 4))
def test_race_for_the_last_slot_place(run):
    """Every shopper wants a different product, so no stock row is shared: only the
    slot row's lock can keep the slot from being overbooked (integration review)."""
    zone, slot, items, shoppers = _last_slot_shoppers(f"slot-{run}")
    gate = MeetAtTheLock(CUSTOMERS, real=placement._slot_problem)
    with mock.patch.object(placement, "_slot_problem", side_effect=gate):
        results = _together([s.place for s in shoppers])
    assert gate.entered == CUSTOMERS and gate.holders == CUSTOMERS
    statuses = [(status, code) for status, code, _ref in results]
    assert statuses.count((201, None)) == 1, statuses
    assert statuses.count((409, "slot_full")) == CUSTOMERS - 1, statuses
    assert Order.objects.filter(slot=slot).count() == 1
    left = [StockLevel.objects.get(product=item).quantity_available for item in items]
    assert sorted(left) == [4] + [5] * (CUSTOMERS - 1)  # losers took nothing
    assert all(_history_adds_up(item) for item in items)


@pytest.mark.django_db(transaction=True)
def test_negative_control_without_the_slot_lock_overbooks():
    """Unsafe version on purpose: the slot is read without its lock and every
    request waits until all have counted. The race above must be able to fail."""
    zone, slot, _items, shoppers = _last_slot_shoppers("slot-control")
    all_have_counted = threading.Barrier(CUSTOMERS)
    real_slot_problem = placement._slot_problem

    def count_then_wait(*args, **kwargs):
        result = real_slot_problem(*args, **kwargs)
        all_have_counted.wait(timeout=TIMEOUT)
        return result

    # Nothing else is shared here (own basket, own product), so switching row
    # locks off everywhere removes exactly the slot's protection.
    with (
        mock.patch.object(QuerySet, "select_for_update", lambda self, *a, **k: self),
        mock.patch.object(placement, "_slot_problem", side_effect=count_then_wait),
    ):
        results = _together([s.place for s in shoppers])
    assert [status for status, _c, _r in results].count(201) > 1, results


def _last_slot_shoppers(slug):
    zone = DeliveryZoneFactory(slug=slug, county="nairobi", mode="slots", fee_kes=150)
    slot = make_slot(zone, starts_in=timedelta(days=1), capacity=1)
    items = []
    for _ in range(CUSTOMERS):
        item = ProductFactory(price_kes=100)
        stock.ensure_stock_level(item)
        stock.set_stock(item, 5)
        items.append(item)
    shoppers = [Shopper(zone, slot, [(item, 1)], total=250) for item in items]
    return zone, slot, items, shoppers


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("run", range(1, 4))
def test_one_customer_double_submitting_with_one_key(run):
    item = _last_unit()
    zone, slot = _shop(f"double-{run}")
    shopper = Shopper(zone, slot, [(item, 1)], total=250)
    key = str(uuid.uuid4())
    results = _together([lambda: shopper.place(key) for _ in range(CUSTOMERS)])
    statuses = [status for status, _code, _ref in results]
    assert sorted(statuses) == [200] * (CUSTOMERS - 1) + [201], results  # never 409 or 400
    assert len({ref for _s, _c, ref in results}) == 1
    assert Order.objects.count() == 1
    assert StockLevel.objects.get(product=item).quantity_available == 0
    assert _history_adds_up(item)

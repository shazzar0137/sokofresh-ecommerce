"""Order status changes, stock holds and expiry (plan §5.2, §5.4; A-2, A-3, A-5).

Times are moved with ``unittest.mock`` on ``timezone.now`` (no extra package).
Concurrency tests use real transactions and threads on PostgreSQL."""

import threading
from datetime import timedelta
from unittest import mock

import pytest
from django.core.management import call_command
from django.db import IntegrityError, InternalError, connections, transaction
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import ProductFactory
from apps.inventory import services as stock
from apps.inventory.models import StockLevel, StockMovement
from apps.orders import services
from apps.orders.models import Order, OrderReservation, OrderStatusEvent
from apps.orders.services import SYSTEM_COMMAND, Actor, TransitionError

from .factories import make_order

S = Order.Status


def _staff():
    return Actor("staff", UserFactory(is_staff=True), "admin")


def _held_order(*, units=None, pay_now=True, hold_minutes=30, status=None):
    """An order holding stock: ``units`` maps product -> quantity. Stock is taken
    the way placement will take it (locked rows, movement from the reservation)."""
    units = units or {ProductFactory(): 2}
    for product in units:
        stock.ensure_stock_level(product)
        if not StockMovement.objects.filter(product=product).exists():
            stock.set_stock(product, 10)
    customer = UserFactory()
    if pay_now:
        order = make_order(
            customer,
            payment_timing="pay_now",
            status=status or S.AWAITING_PAYMENT,
            reserved_until=timezone.now() + timedelta(minutes=hold_minutes),
        )
    else:
        order = make_order(customer, status=status or S.CONFIRMED)
    with transaction.atomic():
        levels = stock.lock_levels(p.pk for p in units)
        for product, quantity in sorted(units.items(), key=lambda pq: pq[0].pk):
            reservation = OrderReservation.objects.create(
                order=order, product=product, quantity=quantity
            )
            stock.take_for_reservation(reservation, levels[product.pk])
    return order


def _available(product) -> int:
    return StockLevel.objects.get(product=product).quantity_available


def _later(minutes):
    return mock.patch(
        "django.utils.timezone.now", return_value=timezone.now() + timedelta(minutes=minutes)
    )


# --- The transition table (A-5) ------------------------------------------------------

ALL = list(S.values)
ALLOWED = {(f, t) for f, targets in services.TRANSITIONS.items() for t in targets}


@pytest.mark.django_db
@pytest.mark.parametrize("from_status", ALL)
@pytest.mark.parametrize("to_status", ALL)
def test_every_transition_is_allowed_or_refused_by_the_table(from_status, to_status):
    pay_now = from_status in (S.AWAITING_PAYMENT, S.EXPIRED)
    order = make_order(
        UserFactory(),
        payment_timing="pay_now" if pay_now else "pay_on_delivery",
        status=from_status,
        reserved_until=timezone.now() - timedelta(minutes=1) if pay_now else None,
    )
    actor = SYSTEM_COMMAND if to_status == S.EXPIRED else _staff()
    if (from_status, to_status) in ALLOWED:
        services.transition(order, to_status, actor, reason="test")
        order.refresh_from_db()
        assert order.status == to_status
        event = order.events.get()
        assert (event.from_status, event.to_status) == (from_status, to_status)
    else:
        with pytest.raises(TransitionError) as caught:
            services.transition(order, to_status, actor, reason="test")
        assert caught.value.code == "transition_not_allowed"
        order.refresh_from_db()
        assert order.status == from_status and not order.events.exists()


@pytest.mark.django_db
@pytest.mark.parametrize("to_status", [S.CANCELLED, S.EXPIRED])
def test_cancel_and_expire_need_a_reason(to_status):
    order = _held_order(hold_minutes=-1)
    actor = SYSTEM_COMMAND if to_status == S.EXPIRED else _staff()
    with pytest.raises(TransitionError) as caught:
        services.transition(order, to_status, actor, reason="  ")
    assert caught.value.code == "reason_required"


@pytest.mark.django_db
def test_only_the_system_expires_and_only_after_the_hold():
    order = _held_order(hold_minutes=30)
    with pytest.raises(TransitionError) as caught:
        services.transition(order, S.EXPIRED, _staff(), reason="x")
    assert caught.value.code == "transition_not_allowed"
    with pytest.raises(TransitionError) as caught:
        services.transition(order, S.EXPIRED, SYSTEM_COMMAND, reason="x")
    assert caught.value.code == "hold_not_ended"


@pytest.mark.django_db
def test_expiry_boundary_is_exact():
    """Payment is open while now < reserved_until; at reserved_until it expires."""
    order = _held_order()
    hold_end = order.reserved_until
    just_before = hold_end - timedelta(microseconds=1)
    with mock.patch("django.utils.timezone.now", return_value=just_before):
        assert services.payment_window_open(order)
        assert services.expire_order(order.pk) is False
    with mock.patch("django.utils.timezone.now", return_value=hold_end):
        assert not services.payment_window_open(order)
        assert services.expire_order(order.pk) is True
    order.refresh_from_db()
    assert order.status == S.EXPIRED


# --- Release and consume (A-2) -------------------------------------------------------


@pytest.mark.django_db
def test_cancel_returns_stock_once_with_a_movement_built_from_the_reservation():
    apples, kale = ProductFactory(), ProductFactory()
    order = _held_order(units={apples: 3, kale: 1}, pay_now=False)
    assert (_available(apples), _available(kale)) == (7, 9)
    staff = _staff()
    services.transition(order, S.CANCELLED, staff, reason="customer_no_show")
    assert (_available(apples), _available(kale)) == (10, 10)
    for reservation in order.reservations.all():
        assert reservation.released_at is not None and reservation.consumed_at is None
        movement = StockMovement.objects.get(
            reservation=reservation, reason=StockMovement.Reason.ORDER_CANCELLED
        )
        assert movement.product_id == reservation.product_id
        assert movement.change == reservation.quantity and movement.actor == staff.user
    # Running the release again (a bug) changes nothing.
    assert services._release_reservations(order, StockMovement.Reason.ORDER_CANCELLED, None) == 0
    assert (_available(apples), _available(kale)) == (10, 10)


@pytest.mark.django_db
def test_delivery_consumes_the_hold_and_a_delivered_order_cannot_be_cancelled():
    product = ProductFactory()
    order = _held_order(units={product: 2}, pay_now=False)
    staff = _staff()
    for status in (S.PREPARING, S.OUT_FOR_DELIVERY, S.DELIVERED):
        services.transition(order, status, staff)
    reservation = order.reservations.get()
    assert reservation.consumed_at is not None and reservation.released_at is None
    assert _available(product) == 8  # sold, not returned
    with pytest.raises(TransitionError):
        services.transition(order, S.CANCELLED, staff, reason="too_late")
    assert _available(product) == 8
    assert stock.held_quantity(product) == 0  # no longer "held by open orders"


@pytest.mark.django_db
def test_released_and_consumed_are_never_cleared_or_changed():
    order = _held_order(pay_now=False)
    services.transition(order, S.CANCELLED, _staff(), reason="x")
    reservation = order.reservations.get()

    def refused(**values):
        with pytest.raises((IntegrityError, InternalError)), transaction.atomic():
            OrderReservation.objects.filter(pk=reservation.pk).update(**values)

    refused(released_at=None)
    refused(released_at=timezone.now())
    refused(quantity=99)
    delivered = _held_order(pay_now=False)
    for status in (S.PREPARING, S.OUT_FOR_DELIVERY, S.DELIVERED):
        services.transition(delivered, status, _staff())
    with pytest.raises((IntegrityError, InternalError)), transaction.atomic():
        delivered.reservations.update(consumed_at=None)


@pytest.mark.django_db
def test_a_movement_must_match_its_reservation():
    """DB review M3-M4: the stock row and the reservation must be the same product."""
    order = _held_order(pay_now=False)
    other = ProductFactory()
    stock.set_stock(other, 5)
    reservation = OrderReservation.objects.create(order=order, product=ProductFactory(), quantity=1)
    with transaction.atomic():
        level = stock.lock_levels([other.pk])[other.pk]
        with pytest.raises(stock.StockError) as caught:
            stock.take_for_reservation(reservation, level)
    assert caught.value.code == "mismatch"
    with pytest.raises(stock.StockError):
        stock.return_for_reservation(reservation, StockMovement.Reason.ADJUSTMENT)


@pytest.mark.django_db
def test_taking_more_than_the_locked_row_has_is_refused():
    product = ProductFactory()
    stock.set_stock(product, 1)
    order = make_order(UserFactory())
    reservation = OrderReservation.objects.create(order=order, product=product, quantity=2)
    with pytest.raises(stock.StockError) as caught, transaction.atomic():
        stock.take_for_reservation(reservation, stock.lock_levels([product.pk])[product.pk])
    assert caught.value.code == "negative_stock"
    assert _available(product) == 1


@pytest.mark.django_db
def test_lock_levels_never_creates_a_row():
    product = ProductFactory()
    StockLevel.objects.filter(product=product).delete()
    with transaction.atomic():
        assert stock.lock_levels([product.pk]) == {}
    assert not StockLevel.objects.filter(product=product).exists()


# --- Expiry ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_the_command_expires_overdue_orders_only_and_twice_is_harmless():
    product = ProductFactory()
    overdue = _held_order(units={product: 2}, hold_minutes=-1)
    fresh = _held_order(units={product: 3}, hold_minutes=30)
    on_delivery = _held_order(units={product: 1}, pay_now=False)
    assert _available(product) == 4
    call_command("expire_unpaid_orders")
    call_command("expire_unpaid_orders")
    for order in (overdue, fresh, on_delivery):
        order.refresh_from_db()
    assert (overdue.status, fresh.status, on_delivery.status) == (
        S.EXPIRED,
        S.AWAITING_PAYMENT,
        S.CONFIRMED,
    )
    assert _available(product) == 6  # only the overdue 2 came back, once
    event = overdue.events.get()
    assert (event.actor_kind, event.actor, event.source, event.reason) == (
        "system",
        None,
        "command",
        services.EXPIRY_REASON,
    )
    assert StockMovement.objects.filter(reason="order_expired").count() == 1


@pytest.mark.django_db
def test_lazy_expiry_only_touches_orders_holding_those_products():
    apples, kale = ProductFactory(), ProductFactory()
    holds_apples = _held_order(units={apples: 1}, hold_minutes=-1)
    holds_kale = _held_order(units={kale: 1}, hold_minutes=-1)
    assert services.expire_overdue(product_ids=[apples.pk], actor=services.SYSTEM_API) == 1
    holds_apples.refresh_from_db()
    holds_kale.refresh_from_db()
    assert holds_apples.status == S.EXPIRED and holds_kale.status == S.AWAITING_PAYMENT
    assert holds_apples.events.get().source == "api"


@pytest.mark.django_db
def test_a_late_payment_never_revives_an_expired_order():
    order = _held_order(hold_minutes=-1)
    services.expire_order(order.pk)
    order.refresh_from_db()
    assert not services.payment_window_open(order)
    for status in (S.CONFIRMED, S.AWAITING_PAYMENT):
        with pytest.raises(TransitionError):
            services.transition(order, status, SYSTEM_COMMAND, reason="late")


@pytest.mark.django_db
def test_history_is_complete_and_in_order():
    order = _held_order(pay_now=False)
    staff = _staff()
    services.transition(order, S.PREPARING, staff)
    services.transition(order, S.CANCELLED, staff, reason="out_of_stock", note="Kale spoiled")
    events = list(order.events.all())
    assert [(e.from_status, e.to_status) for e in events] == [
        (S.CONFIRMED, S.PREPARING),
        (S.PREPARING, S.CANCELLED),
    ]
    assert events[1].note == "Kale spoiled" and events[1].actor == staff.user
    assert OrderStatusEvent.objects.filter(order=order).count() == 2


# --- Shelf counts (plan §5.2 item 5) ----------------------------------------------------


@pytest.mark.django_db
def test_a_shelf_count_subtracts_units_held_by_open_orders():
    product = ProductFactory()
    order = _held_order(units={product: 3}, pay_now=False)  # 10 -> 7 sellable, 3 held
    movement = stock.set_stock_from_count(product, 9, note="Morning count")  # 2 spoiled
    assert _available(product) == 6  # 9 on the shelf = 6 sellable + 3 held
    assert movement.note.startswith("counted 9 = sellable 6 + held 3")
    services.transition(order, S.CANCELLED, _staff(), reason="x")
    assert _available(product) == 9  # the held units come back once: no double count


@pytest.mark.django_db
def test_a_shelf_count_below_the_held_units_is_refused():
    product = ProductFactory()
    _held_order(units={product: 3}, pay_now=False)
    with pytest.raises(stock.StockError) as caught:
        stock.set_stock_from_count(product, 2)
    assert caught.value.code == "count_below_held"
    assert _available(product) == 7


# --- Concurrency (real transactions) ----------------------------------------------------


def _together(*targets):
    """Run each target in its own thread, all starting together. Returns results
    in target order (a TransitionError becomes its code)."""
    barrier = threading.Barrier(len(targets))
    results: list = [None] * len(targets)
    errors: list[BaseException] = []

    def run(index, target):
        try:
            barrier.wait(timeout=10)
            results[index] = target()
        except TransitionError as exc:
            results[index] = exc.code
        except BaseException as exc:  # noqa: BLE001 - re-raised below
            errors.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run, args=(i, t)) for i, t in enumerate(targets)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not [t for t in threads if t.is_alive()], "a thread did not finish"
    if errors:
        raise errors[0]
    return results


@pytest.mark.django_db(transaction=True)
def test_command_and_lazy_expiry_at_once_return_stock_once():
    product = ProductFactory()
    orders = [_held_order(units={product: 2}, hold_minutes=-1) for _ in range(3)]
    assert _available(product) == 4
    results = _together(
        lambda: services.expire_overdue(),
        lambda: services.expire_overdue(product_ids=[product.pk], actor=services.SYSTEM_API),
        lambda: services.expire_overdue(),
    )
    assert sum(results) == 3  # each order expired by exactly one of them
    assert _available(product) == 10
    assert StockMovement.objects.filter(reason="order_expired").count() == 3
    assert {o.status for o in Order.objects.filter(pk__in=[o.pk for o in orders])} == {S.EXPIRED}


@pytest.mark.django_db(transaction=True)
def test_cancel_at_the_same_time_as_expiry_releases_once():
    product = ProductFactory()
    order = _held_order(units={product: 2}, hold_minutes=-1)
    staff = _staff()
    results = _together(
        lambda: (
            services.transition(order.pk, S.CANCELLED, staff, reason="customer_asked")
            and "cancelled"
        ),
        lambda: services.expire_order(order.pk),
    )
    order.refresh_from_db()
    cancelled_won, expired_won = results[0] == "cancelled", results[1] is True
    assert cancelled_won != expired_won, results  # exactly one wins
    assert order.status == (S.CANCELLED if cancelled_won else S.EXPIRED)
    assert _available(product) == 10
    assert StockMovement.objects.filter(reservation__order=order, change__gt=0).count() == 1
    assert order.events.count() == 1


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("payment_first", [True, False])
def test_payment_submission_and_expiry_at_once_exactly_one_wins(payment_first):
    """A-3 hook point (payment itself is Phase 7). A stub takes the order lock,
    checks the payment window with the clock read after the lock and, if open,
    stops the hold timer by marking the order as paid-pending (here: it simply
    records that it won while holding the lock). Expiry takes the same lock and
    checks the opposite rule; whichever goes first wins."""
    order = _held_order()
    payment_has_lock = threading.Event()
    expiry_done = threading.Event()
    release_lock = threading.Event()

    def payment():
        if not payment_first:
            expiry_done.wait(timeout=10)
        with transaction.atomic():
            locked = Order.objects.select_for_update().get(pk=order.pk)
            if payment_first:
                payment_has_lock.set()
                release_lock.wait(timeout=10)
            open_ = services.payment_window_open(locked)  # clock read after the lock
            if open_:
                # Phase 7 moves to awaiting_verification here; Phase 6 has no such
                # status, so the stub ends the hold with a recognisable reason.
                services.transition(locked, S.CANCELLED, SYSTEM_COMMAND, reason="stub_payment")
            return "payment" if open_ else "payment_refused"

    def expiry():
        if payment_first:
            payment_has_lock.wait(timeout=10)
        with _later(31):  # the hold has ended for expiry
            done = services.expire_order(order.pk)
        release_lock.set()
        expiry_done.set()
        return "expired" if done else "expiry_skipped"

    results = _together(payment, expiry)
    order.refresh_from_db()
    if payment_first:
        assert results == ["payment", "expiry_skipped"]
        assert order.events.get().reason == "stub_payment"
    else:
        assert results == ["payment_refused", "expired"]
        assert order.status == S.EXPIRED
    assert order.events.count() == 1

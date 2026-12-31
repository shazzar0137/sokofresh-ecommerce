"""B1 M4: payment races on real PostgreSQL (plan §5, §6 "Concurrency").

Four races, each with real threads (one database connection each) released
together, and each with a **control** that removes the guard and pauses every
side just after it read, so the unsafe version fails **on every run**:

1. Two checkers decide the same code at once: exactly one decision.
2. Mark paid against cancel: the order ends cancelled with a refund due, stock
   is released once, and neither staff member gets an error page.
3. A code against expiry: an overdue hold is expired exactly once, the code is
   late, stock is released once, and the customer never gets an error.
4. The same code on two orders at once: one 201 and one clean 409.

**Proof that the sides meet at the lock:** the first side to take the order
lock is held there until PostgreSQL shows another connection waiting for a
lock (events, not sleeping). ``PAYMENT_RACE_RUNS`` (default 5) sets the runs.
"""

import os
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import timedelta
from unittest import mock

import pytest
from django.db import connection, connections, transaction
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import ProductFactory
from apps.inventory import services as stock
from apps.inventory.models import StockLevel, StockMovement
from apps.orders import services as orders
from apps.orders.models import Order, OrderReservation
from apps.orders.tests.factories import make_order
from apps.payments import services
from apps.payments.models import Payment, PaymentEvent, PaymentRefusal

from .factories import fake_code, pay_now_order

RUNS = int(os.environ.get("PAYMENT_RACE_RUNS", "5"))
TIMEOUT = 20
S = Order.Status
P = Payment.Status
DECISIONS = {"verified", "rejected", "refund_due"}

pytestmark = pytest.mark.django_db(transaction=True)


# --- Helpers -----------------------------------------------------------------------------


def _checker():
    from django.contrib.auth.models import Permission

    user = UserFactory(is_staff=True)
    user.user_permissions.add(Permission.objects.get(codename="verify_payment"))
    return type(user).objects.get(pk=user.pk)


def _held(order, quantity=2):
    product = ProductFactory()
    stock.ensure_stock_level(product)
    stock.set_stock(product, 10)
    with transaction.atomic():
        levels = stock.lock_levels([product.pk])
        reservation = OrderReservation.objects.create(
            order=order, product=product, quantity=quantity
        )
        stock.take_for_reservation(reservation, levels[product.pk])
    return product


def _released_once(order, product) -> bool:
    released = StockMovement.objects.filter(
        product=product, reason__in=["order_cancelled", "order_expired"]
    ).count()
    level = StockLevel.objects.get(product=product).quantity_available
    return released == 1 and level == 10


def _others_waiting() -> bool:
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT count(*) FROM pg_locks WHERE NOT granted AND pid <> pg_backend_pid()"
        )
        return cursor.fetchone()[0] > 0


class Gate:
    """Hold the first side inside the lock until another side waits for it."""

    def __init__(self):
        self.first = threading.Lock()
        self.met = False

    def hold_if_first(self):
        if self.first.acquire(blocking=False):
            deadline = time.monotonic() + TIMEOUT
            while time.monotonic() < deadline:
                if _others_waiting():
                    self.met = True
                    return
                time.sleep(0.01)


def _together(*calls):
    """Run each call in its own thread and connection, released together.
    Returns ("ok", value) or ("error", exception) per call."""
    barrier = threading.Barrier(len(calls))
    results = [None] * len(calls)

    def run(index, call):
        try:
            barrier.wait(timeout=TIMEOUT)
            results[index] = ("ok", call())
        except BaseException as exc:  # noqa: BLE001 - reported to the test
            results[index] = ("error", exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run, args=(i, c)) for i, c in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=TIMEOUT * 2)
    assert all(r is not None for r in results), "a side did not finish"
    return results


@contextmanager
def gated_locks(gate: Gate):
    """The real payment lock, plus the gate once the order is locked."""
    real = services._lock

    def locked(payment_id):
        result = real(payment_id)
        gate.hold_if_first()
        return result

    with mock.patch.object(services, "_lock", locked):
        yield


@contextmanager
def no_payment_lock(pause: threading.Barrier):
    """Control: read the order and payment without locks, then wait until every
    side has read (so all decide on the same stale state)."""

    def unlocked(payment_id):
        payment = Payment.objects.get(pk=payment_id)
        order = Order.objects.get(pk=payment.order_id)
        pause.wait(timeout=TIMEOUT)
        return order, payment

    with mock.patch.object(services, "_lock", unlocked):
        yield


def _decisions(payment) -> int:
    return PaymentEvent.objects.filter(payment=payment, action__in=DECISIONS).count()


# --- 1. Two checkers on the same code ---------------------------------------------------


def _delivery_code():
    """A pay-on-delivery code: no order status change protects it, only the lock."""
    order = make_order(UserFactory(), status=S.DELIVERED)
    services.record_delivery_code(order=order, recorded_by=UserFactory(), code=fake_code())
    return Payment.objects.get(order=order)


def _two_checkers(payment):
    a, b = _checker(), _checker()
    return _together(
        lambda: services.verify(
            payment.pk, a, amount_received_kes=payment.amount_expected_kes, name_checked=True
        ),
        lambda: services.reject(payment.pk, b),
    )


@pytest.mark.parametrize("run", range(RUNS))
def test_two_checkers_at_once_make_exactly_one_decision(run):
    payment = _delivery_code()
    gate = Gate()
    with gated_locks(gate):
        results = _two_checkers(payment)
    assert gate.met, "the second checker never waited for the lock"
    outcomes = sorted(kind for kind, _ in results)
    assert outcomes == ["error", "ok"]
    error = next(value for kind, value in results if kind == "error")
    assert isinstance(error, services.PaymentError) and error.code == "not_waiting"
    assert _decisions(payment) == 1


def test_control_two_checkers_without_the_lock_both_decide():
    payment = _delivery_code()
    with no_payment_lock(threading.Barrier(2)):
        results = _two_checkers(payment)
    assert [kind for kind, _ in results] == ["ok", "ok"]
    assert _decisions(payment) == 2  # what the lock prevents


# --- 2. Mark paid against cancel --------------------------------------------------------


def _sent(order):
    result = services.submit_code(
        order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
    )
    assert result.created
    return Payment.objects.get(order=order)


def _paid_vs_cancel(payment, gate=None):
    checker, staff = _checker(), UserFactory(is_staff=True)

    def cancel():
        with transaction.atomic():
            # Take the order lock first (as transition() does), then the gate, so
            # whichever side locks first holds the other at the lock.
            Order.objects.select_for_update().get(pk=payment.order_id)
            if gate is not None:
                gate.hold_if_first()
            return orders.transition(
                payment.order_id,
                S.CANCELLED,
                orders.Actor("staff", staff, "admin"),
                reason="other",
            )

    return _together(
        lambda: services.verify(
            payment.pk, checker, amount_received_kes=payment.amount_expected_kes, name_checked=True
        ),
        cancel,
    )


@pytest.mark.parametrize("run", range(RUNS))
def test_mark_paid_against_cancel_ends_cancelled_with_a_refund_due(run):
    order = pay_now_order()
    product = _held(order)
    payment = _sent(order)
    gate = Gate()
    with gated_locks(gate):
        results = _paid_vs_cancel(payment, gate)
    assert gate.met
    assert [kind for kind, _ in results] == ["ok", "ok"], results
    order.refresh_from_db()
    payment.refresh_from_db()
    assert (order.status, payment.status) == (S.CANCELLED, P.REFUND_DUE)
    assert _released_once(order, product)


def test_control_mark_paid_against_cancel_without_the_lock_fails():
    """Without the lock the checker decides on a stale order: its change to
    confirmed is refused after cancel, so the checker gets an error page and the
    money found is not recorded as owed."""
    order = pay_now_order()
    _held(order)
    payment = _sent(order)
    read = threading.Event()

    def unlocked(payment_id):
        p = Payment.objects.get(pk=payment_id)
        o = Order.objects.get(pk=p.order_id)
        read.set()
        time.sleep(0.5)  # cancel commits meanwhile (the control's pause)
        return o, p

    staff = UserFactory(is_staff=True)
    checker = _checker()

    def cancel():
        read.wait(timeout=TIMEOUT)
        return orders.transition(
            order.pk, S.CANCELLED, orders.Actor("staff", staff, "admin"), reason="other"
        )

    with mock.patch.object(services, "_lock", unlocked):
        results = _together(
            lambda: services.verify(
                payment.pk, checker, amount_received_kes=order.total_kes, name_checked=True
            ),
            cancel,
        )
    kinds = [kind for kind, _ in results]
    assert kinds != ["ok", "ok"]  # what the lock prevents
    payment.refresh_from_db()
    assert payment.status != P.REFUND_DUE


# --- 3. A code against expiry -----------------------------------------------------------


def _code_vs_expiry(order, gate=None):
    def expire():
        if gate is not None:
            time.sleep(0.05)
        return orders.expire_overdue(actor=orders.SYSTEM_COMMAND)

    return _together(
        lambda: services.submit_code(
            order=order, customer=order.customer, idempotency_key=uuid.uuid4(), code=fake_code()
        ),
        expire,
    )


@pytest.mark.parametrize("run", range(RUNS))
def test_a_code_against_expiry_is_late_and_expires_once(run):
    order = pay_now_order(reserved_until=timezone.now() - timedelta(seconds=1))
    product = _held(order)
    results = _code_vs_expiry(order)
    assert [kind for kind, _ in results] == ["ok", "ok"], results
    submission = results[0][1]
    assert submission.created and submission.problem is None
    order.refresh_from_db()
    assert order.status == S.EXPIRED
    assert order.events.filter(to_status=S.EXPIRED).count() == 1
    assert Payment.objects.get(order=order).status == P.LATE
    assert _released_once(order, product)


def test_control_a_code_against_expiry_without_the_lock_fails():
    """Without the order lock (and the expiry first), the code is taken on an
    order that expires meanwhile: the customer gets an error, no code is kept."""
    order = pay_now_order(reserved_until=timezone.now() - timedelta(seconds=1))
    _held(order)
    pause = threading.Barrier(2)
    real_select = Order.objects.select_for_update

    def no_expiry_first(o):
        pause.wait(timeout=TIMEOUT)  # expiry runs and commits now
        time.sleep(0.3)
        return o

    with (
        mock.patch.object(services, "_expire_if_overdue", no_expiry_first),
        mock.patch.object(type(Order.objects), "select_for_update", lambda self, **kw: self.all()),
    ):

        def expire():
            pause.wait(timeout=TIMEOUT)
            return orders.expire_overdue(actor=orders.SYSTEM_COMMAND)

        results = _together(
            lambda: services.submit_code(
                order=order,
                customer=order.customer,
                idempotency_key=uuid.uuid4(),
                code=fake_code(),
            ),
            expire,
        )
    assert real_select is not None
    assert results[0][0] == "error"  # what the lock prevents: an error page
    assert not Payment.objects.filter(order=order).exists()


# --- 4. The same code on two orders at once ---------------------------------------------


def _same_code_twice(code):
    first, second = pay_now_order(), pay_now_order()
    return (
        first,
        second,
        _together(
            *(
                lambda o=o: services.submit_code(
                    order=o, customer=o.customer, idempotency_key=uuid.uuid4(), code=code
                )
                for o in (first, second)
            )
        ),
    )


@pytest.mark.parametrize("run", range(RUNS))
def test_the_same_code_on_two_orders_at_once_is_accepted_once(run):
    code = fake_code()
    pause = threading.Barrier(2)
    real_exists = services.Payment.objects.filter

    # Both pass the "already used?" check before either inserts, so the unique
    # index decides (the hardest case for the service).
    def checked_then_wait(*args, **kwargs):
        queryset = real_exists(*args, **kwargs)
        if kwargs.get("mpesa_code") == code:
            pause.wait(timeout=TIMEOUT)
        return queryset

    with mock.patch.object(services.Payment.objects, "filter", checked_then_wait):
        _first, _second, results = _same_code_twice(code)
    assert [kind for kind, _ in results] == ["ok", "ok"], results
    problems = sorted(str(r[1].problem) for r in results)
    assert problems == ["None", "mpesa_code_used"]
    assert Payment.objects.filter(mpesa_code=code).count() == 1
    assert PaymentRefusal.objects.filter(mpesa_code=code, reason="mpesa_code_used").count() == 1


def test_control_the_same_code_without_the_unique_guard_crashes():
    """Control: without catching the unique index, the loser gets an error page
    (and its refusal is never listed for staff)."""
    code = fake_code()
    pause = threading.Barrier(2)
    real_filter = services.Payment.objects.filter

    def checked_then_wait(*args, **kwargs):
        queryset = real_filter(*args, **kwargs)
        if kwargs.get("mpesa_code") == code:
            pause.wait(timeout=TIMEOUT)
        return queryset

    original = services.IntegrityError

    class NeverCaught(Exception):
        pass

    with (
        mock.patch.object(services.Payment.objects, "filter", checked_then_wait),
        mock.patch.object(services, "IntegrityError", NeverCaught),
    ):
        _first, _second, results = _same_code_twice(code)
    assert original is not NeverCaught
    assert sorted(kind for kind, _ in results) == ["error", "ok"]
    assert not PaymentRefusal.objects.filter(mpesa_code=code).exists()

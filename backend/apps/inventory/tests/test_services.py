"""Stock changes: services, database rules, append-only history, concurrency."""

import threading

import pytest
from django.db import IntegrityError, connection, connections, transaction

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import ProductFactory
from apps.inventory import services
from apps.inventory.models import StockLevel, StockMovement

pytestmark = pytest.mark.django_db


def test_new_product_gets_a_stock_level_at_zero():
    product = ProductFactory()
    assert product.stock_level.quantity_available == 0
    assert StockMovement.objects.count() == 0


def test_ensure_stock_level_recreates_a_missing_row():
    product = ProductFactory()
    StockLevel.objects.filter(product=product).delete()
    assert services.ensure_stock_level(product).quantity_available == 0


def test_set_stock_writes_a_daily_set_movement_with_actor():
    product = ProductFactory()
    staff = UserFactory(is_staff=True)
    movement = services.set_stock(product, 12, actor=staff, note="Morning count")
    assert (movement.change, movement.quantity_after, movement.reason) == (12, 12, "daily_set")
    assert movement.actor == staff and movement.note == "Morning count"
    product.stock_level.refresh_from_db()
    assert product.stock_level.quantity_available == 12


def test_set_stock_to_the_same_value_changes_nothing():
    product = ProductFactory()
    services.set_stock(product, 5)
    assert services.set_stock(product, 5) is None
    assert StockMovement.objects.count() == 1


def test_adjust_stock_up_and_down():
    product = ProductFactory()
    services.adjust_stock(product, 10)
    movement = services.adjust_stock(product, -3, note="3 spoiled")
    assert (movement.change, movement.quantity_after, movement.reason) == (-3, 7, "adjustment")


def test_adjust_to_exactly_zero_is_allowed():
    product = ProductFactory()
    services.adjust_stock(product, 2)
    assert services.adjust_stock(product, -2).quantity_after == 0


def test_cannot_remove_more_than_is_in_stock():
    product = ProductFactory()
    services.adjust_stock(product, 2)
    with pytest.raises(services.StockError) as exc:
        services.adjust_stock(product, -3)
    assert exc.value.code == "negative_stock"
    product.stock_level.refresh_from_db()
    assert product.stock_level.quantity_available == 2
    assert StockMovement.objects.count() == 1


@pytest.mark.parametrize(
    ("call", "code"),
    [
        (lambda p: services.set_stock(p, -1), "negative_stock"),
        (lambda p: services.set_stock(p, 1.5), "invalid_quantity"),
        (lambda p: services.set_stock(p, True), "invalid_quantity"),
        (lambda p: services.set_stock(p, "5"), "invalid_quantity"),
        (lambda p: services.set_stock(p, services.MAX_STOCK + 1), "quantity_too_large"),
        (lambda p: services.adjust_stock(p, 0), "zero_change"),
        (lambda p: services.adjust_stock(p, 2.0), "invalid_quantity"),
        (lambda p: services.adjust_stock(p, services.MAX_STOCK + 1), "quantity_too_large"),
    ],
)
def test_invalid_changes_are_refused(call, code):
    product = ProductFactory()
    with pytest.raises(services.StockError) as exc:
        call(product)
    assert exc.value.code == code
    assert StockMovement.objects.count() == 0


def test_long_notes_are_cut_to_200_characters():
    product = ProductFactory()
    assert len(services.adjust_stock(product, 1, note="x" * 500).note) == 200


def test_database_refuses_negative_stock_even_without_the_service():
    product = ProductFactory()
    with pytest.raises(IntegrityError), transaction.atomic():
        StockLevel.objects.filter(product=product).update(quantity_available=-1)


def test_database_refuses_zero_change_movements():
    product = ProductFactory()
    with pytest.raises(IntegrityError), transaction.atomic():
        StockMovement.objects.create(
            product=product, change=0, quantity_after=0, reason="adjustment"
        )


def test_database_refuses_unknown_reasons():
    product = ProductFactory()
    with pytest.raises(IntegrityError), transaction.atomic():
        StockMovement.objects.create(product=product, change=1, quantity_after=1, reason="magic")


def test_history_cannot_be_changed_or_deleted_through_django():
    movement = services.adjust_stock(ProductFactory(), 1)
    movement.note = "rewritten"
    with pytest.raises(ValueError, match="history"):
        movement.save()
    with pytest.raises(ValueError, match="history"):
        movement.delete()


@pytest.mark.parametrize(
    "sql",
    [
        "UPDATE inventory_stockmovement SET note = 'x' WHERE id = %s",
        "DELETE FROM inventory_stockmovement WHERE id = %s",
    ],
)
def test_history_cannot_be_changed_or_deleted_with_raw_sql(sql):
    movement = services.adjust_stock(ProductFactory(), 1)
    with pytest.raises(IntegrityError, match="append-only"), transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute(sql, [movement.pk])


def test_queryset_update_of_history_is_refused_by_the_database():
    services.adjust_stock(ProductFactory(), 1)
    with pytest.raises(IntegrityError), transaction.atomic():
        StockMovement.objects.update(note="bulk")


def test_product_with_history_cannot_be_deleted():
    from django.db.models import ProtectedError

    product = ProductFactory()
    services.adjust_stock(product, 1)
    with pytest.raises(ProtectedError):
        product.delete()


@pytest.mark.parametrize(
    ("quantity", "own", "store", "in_stock", "low"),
    [
        (0, None, 10, False, False),
        (5, None, 10, True, True),
        (10, None, 10, True, True),
        (11, None, 10, True, False),
        (5, None, 0, True, False),  # store default 0 = note off
        (5, 3, 10, True, False),  # product's own threshold wins
        (3, 3, 0, True, True),
        (3, 0, 10, True, False),  # product threshold 0 = off for that product
    ],
)
def test_stock_view(quantity, own, store, in_stock, low):
    level = StockLevel(quantity_available=quantity, low_stock_threshold=own)
    view = services.stock_view(level, store)
    assert (view.quantity_available, view.in_stock, view.is_low) == (quantity, in_stock, low)


def test_stock_view_without_a_level_is_out_of_stock():
    view = services.stock_view(None, 10)
    assert (view.quantity_available, view.in_stock, view.is_low) == (0, False, False)


def _run_in_threads(target, count: int) -> list[str]:
    """Run ``target`` in ``count`` threads that start together; fail on any thread error."""
    barrier = threading.Barrier(count)
    results: list[str] = []
    errors: list[BaseException] = []

    def wrapped():
        try:
            barrier.wait(timeout=10)
            results.append(target())
        except services.StockError as exc:
            results.append(exc.code)
        except BaseException as exc:  # noqa: BLE001 - re-raised below (review ARC-14/QA-8)
            errors.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=wrapped) for _ in range(count)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not [t for t in threads if t.is_alive()], "a thread did not finish"
    if errors:
        raise errors[0]
    return results


@pytest.mark.django_db(transaction=True)
def test_concurrent_removals_cannot_oversell_or_lose_updates():
    """Two staff remove the last item at the same moment: exactly one succeeds."""
    product = ProductFactory()
    services.set_stock(product, 1)
    results = _run_in_threads(lambda: services.adjust_stock(product, -1) and "ok", 2)
    assert sorted(results) == ["negative_stock", "ok"]
    product.stock_level.refresh_from_db()
    assert product.stock_level.quantity_available == 0
    assert StockMovement.objects.filter(product=product).count() == 2  # set + one removal


@pytest.mark.django_db(transaction=True)
def test_concurrent_additions_are_all_kept():
    product = ProductFactory()
    _run_in_threads(lambda: services.adjust_stock(product, 2) and "ok", 5)
    product.stock_level.refresh_from_db()
    assert product.stock_level.quantity_available == 10
    assert list(
        StockMovement.objects.filter(product=product)
        .order_by("quantity_after")
        .values_list("quantity_after", flat=True)
    ) == [2, 4, 6, 8, 10]


@pytest.mark.django_db(transaction=True)
def test_set_stock_racing_adjust_stock_keeps_a_consistent_history():
    product = ProductFactory()
    services.set_stock(product, 10)
    calls = iter(
        [lambda: services.set_stock(product, 4), lambda: services.adjust_stock(product, -3)]
    )
    lock = threading.Lock()

    def one():
        with lock:
            call = next(calls)
        return call() and "ok"

    _run_in_threads(one, 2)
    product.stock_level.refresh_from_db()
    last = StockMovement.objects.filter(product=product).order_by("-id").first()
    # Whatever the order, the stored quantity equals the last movement's result.
    assert product.stock_level.quantity_available == last.quantity_after
    assert product.stock_level.quantity_available in (1, 4)


@pytest.mark.django_db(transaction=True)
def test_concurrent_first_changes_create_one_stock_row():
    """ensure_stock_level's IntegrityError fallback: two threads, no row yet."""
    product = ProductFactory()
    StockLevel.objects.filter(product=product).delete()
    _run_in_threads(lambda: services.adjust_stock(product, 1) and "ok", 4)
    assert StockLevel.objects.filter(product=product).count() == 1
    assert StockLevel.objects.get(product=product).quantity_available == 4


def test_ensure_stock_level_falls_back_when_another_request_created_the_row(monkeypatch):
    """The row appears between our "does it exist?" check and our insert."""
    product = ProductFactory()  # its StockLevel row already exists
    real_get = StockLevel.objects.get
    calls = {"n": 0}

    def stale_first_get(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            raise StockLevel.DoesNotExist  # we looked before the other request committed
        return real_get(*args, **kwargs)

    monkeypatch.setattr(StockLevel.objects, "get", stale_first_get)
    level = services.ensure_stock_level(product)  # insert hits the unique key, then re-reads
    assert level.product_id == product.pk
    assert StockLevel.objects.filter(product=product).count() == 1


def test_saving_a_stale_stock_row_does_not_overwrite_the_quantity():
    """A form or script holding an old copy cannot undo someone else's change."""
    product = ProductFactory()
    stale = StockLevel.objects.get(product=product)  # quantity 0
    services.set_stock(product, 8)
    stale.low_stock_threshold = 3
    stale.save()
    fresh = StockLevel.objects.get(product=product)
    assert (fresh.quantity_available, fresh.low_stock_threshold) == (8, 3)

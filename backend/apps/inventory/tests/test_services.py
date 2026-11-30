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


@pytest.mark.django_db(transaction=True)
def test_concurrent_removals_cannot_oversell_or_lose_updates():
    """Two staff remove the last item at the same moment: exactly one succeeds."""
    product = ProductFactory()
    services.set_stock(product, 1)
    barrier = threading.Barrier(2)
    results: list[str] = []

    def remove_one():
        try:
            barrier.wait(timeout=5)
            services.adjust_stock(product, -1)
            results.append("ok")
        except services.StockError as exc:
            results.append(exc.code)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=remove_one) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)

    assert sorted(results) == ["negative_stock", "ok"]
    product.stock_level.refresh_from_db()
    assert product.stock_level.quantity_available == 0
    assert StockMovement.objects.filter(product=product).count() == 2  # set + one removal


@pytest.mark.django_db(transaction=True)
def test_concurrent_additions_are_all_kept():
    product = ProductFactory()
    barrier = threading.Barrier(5)

    def add_two():
        try:
            barrier.wait(timeout=5)
            services.adjust_stock(product, 2)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=add_two) for _ in range(5)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)

    product.stock_level.refresh_from_db()
    assert product.stock_level.quantity_available == 10
    assert list(
        StockMovement.objects.filter(product=product)
        .order_by("quantity_after")
        .values_list("quantity_after", flat=True)
    ) == [2, 4, 6, 8, 10]


def test_saving_a_stale_stock_row_does_not_overwrite_the_quantity():
    """A form or script holding an old copy cannot undo someone else's change."""
    product = ProductFactory()
    stale = StockLevel.objects.get(product=product)  # quantity 0
    services.set_stock(product, 8)
    stale.low_stock_threshold = 3
    stale.save()
    fresh = StockLevel.objects.get(product=product)
    assert (fresh.quantity_available, fresh.low_stock_threshold) == (8, 3)

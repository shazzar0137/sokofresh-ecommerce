"""D-098 (KI-043): overdue pay-now holds come back on the shop's own requests,
so correct stock never depends on a scheduler running."""

import threading
from datetime import timedelta
from unittest import mock

import pytest
from django.db import connection, connections, transaction
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import DeliveryZoneFactory, MealKitFactory, MealKitItemFactory
from apps.inventory import services as stock
from apps.inventory.models import StockLevel
from apps.orders import lazy_expiry, services
from apps.orders.models import Order, OrderReservation

from .factories import make_address, make_order
from .test_place_order import product, put_in_basket

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def fresh_interval(settings):
    settings.LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS = 30
    lazy_expiry.reset_catalogue_interval()
    yield
    lazy_expiry.reset_catalogue_interval()


def _overdue_hold(item, quantity=1, minutes_ago=1):
    """A pay-now order whose hold ended, holding ``quantity`` of ``item``."""
    order = make_order(
        UserFactory(),
        payment_timing="pay_now",
        status="awaiting_payment",
        reserved_until=timezone.now() - timedelta(minutes=minutes_ago),
    )
    with transaction.atomic():
        reservation = OrderReservation.objects.create(order=order, product=item, quantity=quantity)
        stock.take_for_reservation(reservation, stock.lock_levels([item.pk])[item.pk])
    return order


def _available(item):
    return StockLevel.objects.get(product=item).quantity_available


def test_a_sold_out_product_is_back_on_the_next_shop_page():
    item = product(stock=1)
    order = _overdue_hold(item)
    assert _available(item) == 0
    response = Client().get(f"/api/v1/products/{item.slug}")
    assert response.status_code == 200
    assert response.json()["stock"]["status"] == "in_stock"
    order.refresh_from_db()
    assert order.status == "expired" and order.events.get().source == "api"
    assert _available(item) == 1


@pytest.mark.parametrize("path", ["/api/v1/products", "/api/v1/meal-kits"])
def test_every_catalogue_list_read_returns_overdue_holds(path):
    item = product(stock=1)
    kit = MealKitFactory()
    MealKitItemFactory(meal_kit=kit, product=item, quantity=1)
    _overdue_hold(item)
    assert Client().get(path).status_code == 200
    assert _available(item) == 1


def test_catalogue_reads_check_at_most_once_per_interval_per_process():
    first, second = product(stock=1), product(stock=1)
    _overdue_hold(first)
    Client().get(f"/api/v1/products/{first.slug}")
    assert _available(first) == 1
    _overdue_hold(second)  # overdue after the check: the next read within 30 s skips
    Client().get(f"/api/v1/products/{second.slug}")
    assert _available(second) == 0
    lazy_expiry.reset_catalogue_interval()  # the interval has passed
    Client().get(f"/api/v1/products/{second.slug}")
    assert _available(second) == 1


def test_nothing_is_written_when_nothing_is_overdue(django_assert_max_num_queries):
    held = make_order(
        UserFactory(),
        payment_timing="pay_now",
        status="awaiting_payment",
        reserved_until=timezone.now() + timedelta(minutes=10),  # still open
    )
    with mock.patch.object(services, "expire_overdue") as expire:
        assert lazy_expiry.before_stock_change() == 0
    expire.assert_not_called()
    held.refresh_from_db()
    assert held.status == "awaiting_payment"
    with django_assert_max_num_queries(1):  # one indexed EXISTS
        lazy_expiry.before_stock_change()


def test_a_failing_expiry_never_breaks_the_shop_page(caplog):
    item = product(stock=1)
    _overdue_hold(item)
    with mock.patch.object(services, "expire_overdue", side_effect=RuntimeError("db hiccup")):
        response = Client().get(f"/api/v1/products/{item.slug}")
    assert response.status_code == 200
    assert "Lazy expiry failed" in caplog.text


def test_a_basket_add_returns_the_hold_first_without_any_placement():
    item = product(stock=1)
    _overdue_hold(item)
    lazy_expiry.reset_catalogue_interval()
    client = Client()
    client.get("/_allauth/browser/v1/config")
    # Pretend the catalogue check just ran (within the interval): only the basket
    # write can return the hold now.
    with mock.patch.object(lazy_expiry, "before_catalogue_read", return_value=0):
        response = client.post(
            "/api/v1/basket/lines",
            {"product": item.slug, "quantity": 1},
            content_type="application/json",
        )
    assert response.status_code == 200, response.json()
    assert _available(item) == 1


def test_raising_a_basket_quantity_returns_the_hold_first():
    item = product(stock=2)
    customer = UserFactory()
    line = put_in_basket(customer, item, 1)
    _overdue_hold(item, quantity=1)  # 1 left sellable, 1 held by an overdue order
    client = Client()
    client.force_login(customer)
    response = client.patch(
        f"/api/v1/basket/lines/{line.public_id}", {"quantity": 2}, content_type="application/json"
    )
    assert response.status_code == 200, response.json()


def test_the_quote_returns_the_hold_first_so_its_stock_flag_is_right():
    item = product(stock=1)
    customer = UserFactory()
    put_in_basket(customer, item, 1)
    _overdue_hold(item)
    zone = DeliveryZoneFactory(slug="kilimani", county="nairobi", mode="slots")
    address = make_address(customer, zone)
    client = Client()
    client.force_login(customer)
    quote = client.post(
        "/api/v1/delivery/quote",
        {"address": str(address.public_id)},
        content_type="application/json",
    ).json()
    assert quote["has_stock_problems"] is False


@pytest.mark.django_db(transaction=True)
def test_lazy_expiry_runs_outside_any_transaction_on_each_hook():
    item = product(stock=1)
    seen = []
    real = services.expire_overdue

    def record(**kwargs):
        seen.append(connection.in_atomic_block)
        return real(**kwargs)

    with mock.patch.object(services, "expire_overdue", side_effect=record):
        _overdue_hold(item)
        Client().get(f"/api/v1/products/{item.slug}")
        _overdue_hold(item)  # stock back to 0, a new overdue hold
        client = Client()
        client.get("/_allauth/browser/v1/config")
        client.post(
            "/api/v1/basket/lines",
            {"product": item.slug, "quantity": 1},
            content_type="application/json",
        )
    assert seen == [False, False]


@pytest.mark.django_db(transaction=True)
def test_a_shop_page_never_waits_for_an_order_someone_else_holds():
    """skip_locked: staff hold the overdue order; the page answers at once and the
    order is returned by a later request."""
    item = product(stock=1)
    order = _overdue_hold(item)
    holding, page_done = threading.Event(), threading.Event()

    def staff_hold():
        try:
            with transaction.atomic():
                Order.objects.select_for_update().get(pk=order.pk)
                holding.set()
                page_done.wait(timeout=10)
        finally:
            connections.close_all()

    thread = threading.Thread(target=staff_hold)
    thread.start()
    assert holding.wait(timeout=10)
    response = Client().get(f"/api/v1/products/{item.slug}")
    page_done.set()
    thread.join(timeout=10)
    assert response.status_code == 200
    assert response.json()["stock"]["status"] == "out_of_stock"  # skipped, not waited
    lazy_expiry.reset_catalogue_interval()
    Client().get(f"/api/v1/products/{item.slug}")
    assert _available(item) == 1

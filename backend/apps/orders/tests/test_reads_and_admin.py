"""Milestone 7: customer order reads (C-8, C-9) and the staff order admin
(plan §5.4–5.5)."""

import threading
from datetime import timedelta

import pytest
from django.conf import settings
from django.contrib.admin.models import LogEntry
from django.db import connections
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import ProductFactory
from apps.inventory import services as stock
from apps.inventory.models import StockLevel
from apps.orders import services
from apps.orders.models import Order, OrderLine, OrderReservation, OrderStatusEvent
from apps.orders.services import Actor, TransitionError

from .factories import make_order

ADMIN = "/" + settings.ADMIN_URL
ORDERS = "/api/v1/orders"
S = Order.Status


def _placed(customer, *, quantity=2, minutes_ago=0, product=None):
    """An order as placement leaves it: a line, a hold and the first event."""
    product = product or ProductFactory(price_kes=100)
    stock.ensure_stock_level(product)
    if not StockLevel.objects.get(product=product).quantity_available:
        stock.set_stock(product, 10)
    order = make_order(customer, subtotal_kes=100 * quantity, total_kes=100 * quantity + 150)
    OrderLine.objects.create(
        order=order,
        position=1,
        kind="product",
        product=product,
        slug=product.slug,
        name_en=product.name_en,
        name_sw=product.name_sw,
        unit_price_kes=100,
        quantity=quantity,
        line_total_kes=100 * quantity,
    )
    from django.db import transaction

    with transaction.atomic():
        reservation = OrderReservation.objects.create(
            order=order, product=product, quantity=quantity
        )
        stock.take_for_reservation(reservation, stock.lock_levels([product.pk])[product.pk])
    OrderStatusEvent.objects.create(
        order=order,
        from_status="",
        to_status=order.status,
        actor_kind="customer",
        actor=customer,
        source="api",
    )
    if minutes_ago:
        Order.objects.filter(pk=order.pk).update(
            placed_at=timezone.now() - timedelta(minutes=minutes_ago)
        )
    return order


@pytest.fixture
def customer(db):
    return UserFactory()


@pytest.fixture
def shopper(customer):
    client = Client()
    client.force_login(customer)
    return client


# --- C-8: the customer's orders ----------------------------------------------------------


@pytest.mark.django_db
def test_the_list_shows_only_my_orders_newest_first(shopper, customer):
    older = _placed(customer, quantity=2, minutes_ago=60)
    newer = _placed(customer, quantity=3)
    _placed(UserFactory())  # someone else's
    data = shopper.get(ORDERS).json()
    assert data["count"] == 2 and data["next"] is None and data["previous"] is None
    assert [o["reference"] for o in data["results"]] == [newer.reference, older.reference]
    assert data["results"][0] == {
        "reference": newer.reference,
        "status": "confirmed",
        "payment_timing": "pay_on_delivery",
        "reserved_until": None,
        "placed_at": data["results"][0]["placed_at"],
        "item_count": 3,
        "total_kes": 450,
        "payment_status": None,  # contract v0.5.0 (no payment records before B1)
    }
    assert data["results"][0]["placed_at"].endswith("+03:00")


@pytest.mark.django_db
def test_the_list_pages_like_the_catalogue(shopper, customer):
    for minutes in range(3):
        _placed(customer, minutes_ago=minutes + 1)
    page = shopper.get(f"{ORDERS}?page_size=2").json()
    assert page["count"] == 3 and len(page["results"]) == 2
    assert page["next"] == "/api/v1/orders?page=2&page_size=2"
    assert len(shopper.get(page["next"]).json()["results"]) == 1
    for bad in ("page=0", "page=x", "page_size=0", "page_size=101", "page=1.5"):
        assert shopper.get(f"{ORDERS}?{bad}").status_code == 422, bad
    assert shopper.get(f"{ORDERS}?page=9").status_code == 404


@pytest.mark.django_db
def test_an_empty_list(shopper):
    assert shopper.get(ORDERS).json() == {
        "count": 0,
        "next": None,
        "previous": None,
        "results": [],
    }


# --- C-9: one order --------------------------------------------------------------------------


@pytest.mark.django_db
@pytest.mark.parametrize("how", ["exact", "lower", "spaces"])
def test_an_order_reads_by_its_reference_in_any_case(shopper, customer, how):
    order = _placed(customer)
    raw = {"exact": order.reference, "lower": order.reference.lower(), "spaces": ""}[how]
    if how == "spaces":
        raw = f"%20{order.reference.lower()}%20"
    response = shopper.get(f"{ORDERS}/{raw}")
    assert response.status_code == 200, response.content
    assert response.json()["reference"] == order.reference


@pytest.mark.django_db
def test_someone_elses_order_is_404_like_one_that_does_not_exist(shopper):
    theirs = _placed(UserFactory())
    for reference in (theirs.reference, "SF-ZZZZZZZZ", "nonsense"):
        response = shopper.get(f"{ORDERS}/{reference}")
        assert response.status_code == 404 and response.json()["code"] == "not_found"


@pytest.mark.django_db
def test_the_history_shows_status_and_time_only(shopper, customer):
    order = _placed(customer)
    staff = Actor("staff", UserFactory(is_staff=True), "admin")
    services.transition(order, S.PREPARING, staff, note="Packed by Wanjiru")
    services.transition(order, S.CANCELLED, staff, reason="items_unavailable", note="Kale off")
    data = shopper.get(f"{ORDERS}/{order.reference}").json()
    assert [(h["status"]) for h in data["history"]] == ["confirmed", "preparing", "cancelled"]
    assert set(data["history"][0]) == {"status", "changed_at"}
    text = str(data)
    for hidden in ("Wanjiru", "Kale off", "items_unavailable", "staff", "admin"):
        assert hidden not in text  # notes, reasons, actors, sources never shown


@pytest.mark.django_db
def test_order_reads_need_sign_in():
    assert Client().get(ORDERS).status_code == 401
    assert Client().get(f"{ORDERS}/SF-ABCDEFGH").status_code == 401


# --- Staff admin ------------------------------------------------------------------------------


@pytest.fixture
def staff(admin_login, staff_user):
    return admin_login(staff_user)


@pytest.fixture
def plain_staff(admin_login, db):
    """A staff account with no order permissions (not in the Staff group)."""
    from apps.accounts.models import User

    user = User.objects.create_user(
        "0711000099", password="a-long-staff-password-1", is_staff=True, full_name="No Perms"
    )
    return admin_login(user)


def _action(client, action, orders, **extra):
    return client.post(
        f"{ADMIN}orders/order/",
        {"action": action, "_selected_action": [o.pk for o in orders], **extra},
        follow=True,
    )


@pytest.mark.django_db
def test_staff_see_orders_read_only_with_map_link_and_history(staff, customer):
    order = _placed(customer)
    listing = staff.get(f"{ADMIN}orders/order/")
    assert listing.status_code == 200 and order.reference in listing.content.decode()
    page = staff.get(f"{ADMIN}orders/order/{order.pk}/change/").content.decode()
    assert "https://www.google.com/maps/search/?api=1&amp;query=-1.292100,36.787600" in page
    assert "Status history" in page and "Customer" in page
    assert customer.phone not in page  # masked, never the full number
    assert 'name="status"' not in page  # read-only
    assert staff.get(f"{ADMIN}orders/order/add/").status_code == 403
    assert staff.get(f"{ADMIN}orders/order/{order.pk}/delete/").status_code == 403
    response = staff.post(f"{ADMIN}orders/order/{order.pk}/change/", {"status": "delivered"})
    assert response.status_code == 403
    order.refresh_from_db()
    assert order.status == S.CONFIRMED


@pytest.mark.django_db
def test_staff_move_an_order_along_with_actions(staff, staff_user, customer):
    order = _placed(customer)
    for action, status in (
        ("start_preparing", S.PREPARING),
        ("send_out", S.OUT_FOR_DELIVERY),
        ("mark_delivered", S.DELIVERED),
    ):
        response = _action(staff, action, [order])
        assert response.status_code == 200
        order.refresh_from_db()
        assert order.status == status
    events = list(order.events.order_by("id"))
    assert [e.to_status for e in events] == [
        "confirmed",
        "preparing",
        "out_for_delivery",
        "delivered",
    ]
    assert all(e.actor == staff_user and e.source == "admin" for e in events[1:])
    assert order.reservations.get().consumed_at is not None
    assert LogEntry.objects.filter(object_id=str(order.pk)).count() == 3


@pytest.mark.django_db
def test_a_refused_action_says_so_and_changes_nothing(staff, customer):
    order = _placed(customer)  # confirmed: cannot be delivered yet
    response = _action(staff, "mark_delivered", [order])
    page = response.content.decode()
    assert "Not changed" in page and order.reference in page
    order.refresh_from_db()
    assert order.status == S.CONFIRMED and order.events.count() == 1


@pytest.mark.django_db
def test_cancel_asks_for_a_reason_and_returns_stock(staff, staff_user, customer):
    product = ProductFactory(price_kes=100)
    order = _placed(customer, quantity=4, product=product)
    assert StockLevel.objects.get(product=product).quantity_available == 6
    confirm = _action(staff, "cancel", [order])
    page = confirm.content.decode()
    assert "Cancel orders" in page and order.reference in page and 'name="reason"' in page
    order.refresh_from_db()
    assert order.status == S.CONFIRMED  # nothing until confirmed
    # "Other" needs a note.
    again = _action(staff, "cancel", [order], confirm="yes", reason="other", note="")
    assert "Say why in the note" in again.content.decode()
    order.refresh_from_db()
    assert order.status == S.CONFIRMED
    done = _action(
        staff, "cancel", [order], confirm="yes", reason="customer_asked", note="Called us"
    )
    assert done.status_code == 200
    order.refresh_from_db()
    assert order.status == S.CANCELLED
    event = order.events.order_by("id").last()
    assert (event.reason, event.note, event.actor, event.source) == (
        "customer_asked",
        "Called us",
        staff_user,
        "admin",
    )
    assert StockLevel.objects.get(product=product).quantity_available == 10


@pytest.mark.django_db
def test_an_unknown_cancel_reason_is_refused(staff, customer):
    order = _placed(customer)
    response = _action(staff, "cancel", [order], confirm="yes", reason="because")
    assert "Select a valid choice" in response.content.decode()
    order.refresh_from_db()
    assert order.status == S.CONFIRMED


@pytest.mark.django_db
def test_staff_without_order_permissions_cannot_see_or_act(plain_staff, customer):
    order = _placed(customer)
    assert plain_staff.get(f"{ADMIN}orders/order/").status_code == 403
    _action(plain_staff, "cancel", [order], confirm="yes", reason="customer_asked")
    order.refresh_from_db()
    assert order.status == S.CONFIRMED


@pytest.mark.django_db
def test_a_viewer_without_action_permissions_sees_no_actions(admin_login, customer):
    from django.contrib.auth.models import Permission

    from apps.accounts.models import User

    user = User.objects.create_user(
        "0711000098", password="a-long-staff-password-1", is_staff=True, full_name="Viewer"
    )
    user.user_permissions.add(Permission.objects.get(codename="view_order"))
    viewer = admin_login(user)
    order = _placed(customer)
    page = viewer.get(f"{ADMIN}orders/order/").content.decode()
    assert order.reference in page
    assert 'value="start_preparing"' not in page and 'value="cancel"' not in page
    _action(viewer, "start_preparing", [order])
    order.refresh_from_db()
    assert order.status == S.CONFIRMED


# --- Two staff at once (plan §5.4 test) --------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_staff_acting_at_once_one_wins_and_one_gets_a_clear_error():
    customer = UserFactory()
    order = _placed(customer)
    first = Actor("staff", UserFactory(is_staff=True), "admin")
    second = Actor("staff", UserFactory(is_staff=True), "admin")
    barrier = threading.Barrier(2)
    results: list = [None, None]

    def act(index, actor, to_status, reason):
        try:
            barrier.wait(timeout=10)
            services.transition(order.pk, to_status, actor, reason=reason)
            results[index] = "done"
        except TransitionError as exc:
            results[index] = exc.code
        finally:
            connections.close_all()

    threads = [
        # Both press "Start preparing" on the same order at the same moment.
        threading.Thread(target=act, args=(0, first, S.PREPARING, "")),
        threading.Thread(target=act, args=(1, second, S.PREPARING, "")),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(results) == ["done", "transition_not_allowed"], results
    order.refresh_from_db()
    assert order.status == S.PREPARING
    assert order.events.count() == 2  # placement + the one winner
    winner = order.events.order_by("id").last()
    assert winner.to_status == order.status

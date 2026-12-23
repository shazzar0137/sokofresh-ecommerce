"""Phase 6 integration review (2026-12-23): each test failed before its fix."""

from datetime import timedelta
from unittest import mock

import pytest
from django.conf import settings
from django.db.models import QuerySet
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import DeliverySlot
from apps.orders import placement

from .factories import make_address, make_slot
from .test_lazy_expiry import _available, _overdue_hold
from .test_place_order import product

pytestmark = pytest.mark.django_db
ADMIN = "/" + settings.ADMIN_URL


@pytest.fixture
def client():
    c = Client(raise_request_exception=False)
    c.force_login(UserFactory())
    return c


# --- SEC-003: a NUL character is a wrong value, never a server error ---------------------


@pytest.mark.parametrize("reference", ["%00", "SF-7K3M9QX2%00", "%00SF-7K3M9QX2"])
def test_an_order_reference_with_a_nul_character_is_not_found(client, reference):
    response = client.get(f"/api/v1/orders/{reference}")
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_a_slot_zone_with_a_nul_character_is_a_validation_error(client):
    response = client.get("/api/v1/delivery/slots?zone=%00")
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


@pytest.mark.parametrize(
    "path",
    [
        "products/%00",
        "meal-kits/%00",
        "products?q=%00",
        "products?category=%00",
        "products?page=%00",
        "orders?page=%00",
        "addresses/%00",
    ],
)
def test_other_reads_already_refuse_a_nul_character(client, path):
    assert client.get(f"/api/v1/{path}").status_code in (400, 404, 422)


# --- SEC-002: staff see saved addresses only through orders (D-098, KI-045) --------------


def test_deleting_a_zone_in_admin_never_shows_customers_saved_addresses(admin_login, superuser):
    zone = DeliveryZoneFactory(mode="slots")
    address = make_address(
        UserFactory(), zone, label="Mum's house", address_text="Plot 7, Secret Lane"
    )
    assert "Secret" not in str(address) and "Mum" not in str(address)
    page = admin_login(superuser).get(f"{ADMIN}delivery/deliveryzone/{zone.pk}/delete/")
    assert page.status_code == 200
    text = page.content.decode()
    assert "Secret Lane" not in text and "Mum" not in text


# --- Overdue holds come back before the baskets are combined at sign-in ------------------


def _add(client, item, quantity):
    response = client.post(
        "/api/v1/basket/lines",
        {"product": item.slug, "quantity": quantity},
        content_type="application/json",
    )
    assert response.status_code == 200, response.json()


def test_signing_in_returns_overdue_holds_before_combining_baskets():
    """1 in the account and 1 as a guest make 2, though an unpaid order whose time
    ended still held both units when the customer signed in."""
    customer, item = UserFactory(), product(stock=2)
    account, guest = Client(), Client()
    account.force_login(customer)
    _add(account, item, 1)
    _add(guest, item, 1)
    _overdue_hold(item, quantity=2)
    assert _available(item) == 0
    guest.force_login(customer)
    (line,) = guest.get("/api/v1/basket").json()["lines"]
    assert line["quantity"] == 2


# --- The slot's cut-off is judged at the moment the slot row is held ---------------------


def test_the_cutoff_is_checked_after_waiting_for_the_slot_row():
    """A request that waited for the slot row past the cut-off must be refused."""
    zone = DeliveryZoneFactory(mode="slots")
    slot = make_slot(zone)
    after_the_wait = slot.cutoff_at + timedelta(seconds=1)
    clock = {"now": slot.cutoff_at - timedelta(seconds=1)}
    real = QuerySet.first

    def slow_lock(self):
        row = real(self)
        if self.model is DeliverySlot and self.query.select_for_update:
            clock["now"] = after_the_wait
        return row

    with (
        mock.patch.object(QuerySet, "first", slow_lock),
        mock.patch.object(timezone, "now", side_effect=lambda: clock["now"]),
    ):
        _row, problem = placement._slot_problem(slot)
    assert problem is not None and problem.code == "slot_unavailable"

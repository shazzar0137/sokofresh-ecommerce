"""Admin for delivery slots (Admin role edits, Staff view) and saved addresses
(read-only for everyone)."""

from datetime import timedelta

import pytest
from django.conf import settings
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import DeliverySlot
from apps.orders.tests.factories import make_address, make_slot

pytestmark = pytest.mark.django_db
ADMIN = "/" + settings.ADMIN_URL
SLOTS = f"{ADMIN}delivery/deliveryslot/"
ADDRESSES = f"{ADMIN}delivery/address/"


def _form(zone, start):
    local = timezone.localtime(start)
    return {
        "zone": zone.pk,
        "starts_at_0": local.strftime("%Y-%m-%d"),
        "starts_at_1": local.strftime("%H:%M:%S"),
        "ends_at_0": local.strftime("%Y-%m-%d"),
        "ends_at_1": (local + timedelta(hours=2)).strftime("%H:%M:%S"),
        "cutoff_at_0": local.strftime("%Y-%m-%d"),
        "cutoff_at_1": (local - timedelta(hours=2)).strftime("%H:%M:%S"),
        "capacity": "8",
        "is_active": "on",
    }


def _start():
    now = timezone.localtime() + timedelta(days=2)
    return now.replace(hour=12, minute=0, second=0, microsecond=0)


def test_staff_can_view_slots_but_not_change_them(admin_login, staff_user):
    client = admin_login(staff_user)
    zone = DeliveryZoneFactory(mode="slots")
    slot = make_slot(zone)
    address = make_address(UserFactory(), zone)
    assert client.get(SLOTS).status_code == 200
    assert client.get(f"{SLOTS}add/").status_code == 403
    assert client.get(f"{ADDRESSES}{address.pk}/change/").status_code == 404  # D-098: no page
    assert client.post(f"{SLOTS}{slot.pk}/change/", _form(zone, _start())).status_code == 403


def test_admin_role_adds_a_slot(admin_login, admin_role_user):
    client = admin_login(admin_role_user)
    zone = DeliveryZoneFactory(mode="slots")
    response = client.post(f"{SLOTS}add/", _form(zone, _start()))
    assert response.status_code == 302, response.content[:500]
    slot = DeliverySlot.objects.get()
    assert slot.capacity == 8 and slot.cutoff_at < slot.starts_at < slot.ends_at


def test_a_slot_cannot_belong_to_a_fast_zone_or_end_before_it_starts(admin_login, admin_role_user):
    client = admin_login(admin_role_user)
    fast = DeliveryZoneFactory(mode="fast", eta_min_minutes=30, eta_max_minutes=60)
    response = client.post(f"{SLOTS}add/", _form(fast, _start()))
    assert response.status_code == 200 and not DeliverySlot.objects.exists()
    zone = DeliveryZoneFactory(mode="slots")
    form = _form(zone, _start())
    form["ends_at_1"] = "11:00:00"
    response = client.post(f"{SLOTS}add/", form)
    assert response.status_code == 200 and not DeliverySlot.objects.exists()


def test_slots_are_never_deleted_and_saved_addresses_have_no_admin(admin_login, superuser):
    client = admin_login(superuser)
    zone = DeliveryZoneFactory(mode="slots")
    slot = make_slot(zone)
    address = make_address(UserFactory(), zone)
    assert client.get(f"{SLOTS}{slot.pk}/delete/").status_code == 403
    # D-098 (KI-045): staff see addresses only through orders; not even superusers
    # get a saved-address page.
    for url in ("", "add/", f"{address.pk}/change/", f"{address.pk}/delete/"):
        assert client.get(f"{ADDRESSES}{url}").status_code == 404, url


def test_earlier_grants_of_the_address_permission_are_taken_back(db):
    """D-098 (KI-045): databases set up by earlier versions gave both roles
    delivery.view_address; the role sync now removes it."""
    from django.contrib.auth.models import Group, Permission

    from apps.store.permissions import sync_role_permissions

    view_address = Permission.objects.get(
        content_type__app_label="delivery", codename="view_address"
    )
    for name in ("Staff", "Admin"):
        Group.objects.get(name=name).permissions.add(view_address)
    sync_role_permissions()
    for name in ("Staff", "Admin"):
        assert not Group.objects.get(name=name).permissions.filter(pk=view_address.pk).exists()
    assert Group.objects.get(name="Staff").permissions.filter(codename="view_deliveryslot").exists()

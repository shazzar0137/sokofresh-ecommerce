"""Store settings: one row, payment-timing rule, validation; role permissions; audit."""

from decimal import Decimal

import pytest
from django.contrib.auth.models import Group
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction

from apps.store.models import StoreSettings
from apps.store.permissions import sync_role_permissions

pytestmark = pytest.mark.django_db


def _integrity(fn):
    with pytest.raises(IntegrityError), transaction.atomic():
        fn()


def test_load_creates_one_row_with_neutral_defaults():
    settings_row = StoreSettings.load()
    assert StoreSettings.load().pk == settings_row.pk
    assert StoreSettings.objects.count() == 1
    assert settings_row.free_delivery_threshold_kes is None
    assert settings_row.low_stock_threshold == 0
    assert settings_row.announcement_is_active is False
    assert settings_row.fast_radius_km == 42  # approved B-14
    assert settings_row.allow_pay_now and settings_row.allow_pay_on_delivery


def test_a_second_row_is_refused():
    StoreSettings.load()
    _integrity(lambda: StoreSettings.objects.create())
    _integrity(lambda: StoreSettings.objects.create(singleton=False))


def test_at_least_one_payment_timing_is_required():
    row = StoreSettings.load()
    _integrity(
        lambda: StoreSettings.objects.filter(pk=row.pk).update(
            allow_pay_now=False, allow_pay_on_delivery=False
        )
    )
    row.allow_pay_now = row.allow_pay_on_delivery = False
    with pytest.raises(ValidationError) as exc:
        row.full_clean()
    assert "allow_pay_on_delivery" in exc.value.message_dict


@pytest.mark.parametrize(
    "fields",
    [
        {"fast_radius_km": 0},
        {"fast_radius_km": 201},
        {"free_delivery_threshold_kes": 0},
        {"dispatch_latitude": Decimal("1.0")},  # longitude missing
        {"dispatch_latitude": Decimal("91"), "dispatch_longitude": Decimal("36.8")},
        {"dispatch_latitude": Decimal("-1.28"), "dispatch_longitude": Decimal("181")},
    ],
)
def test_database_rejects_invalid_settings(fields):
    row = StoreSettings.load()
    _integrity(lambda: StoreSettings.objects.filter(pk=row.pk).update(**fields))


def test_dispatch_point_must_be_complete_in_forms():
    row = StoreSettings.load()
    row.dispatch_latitude = Decimal("-1.283")
    with pytest.raises(ValidationError) as exc:
        row.full_clean()
    assert "dispatch_longitude" in exc.value.message_dict


def test_active_announcement_needs_text():
    row = StoreSettings.load()
    row.announcement_is_active = True
    with pytest.raises(ValidationError) as exc:
        row.full_clean()
    assert "announcement_text" in exc.value.message_dict


def test_role_permissions_staff_and_admin():
    sync_role_permissions()
    staff = set(Group.objects.get(name="Staff").permissions.values_list("codename", flat=True))
    admin = set(Group.objects.get(name="Admin").permissions.values_list("codename", flat=True))
    assert {"change_product", "add_product", "change_stocklevel", "view_stockmovement"} <= staff
    assert {"view_storesettings", "view_deliveryzone", "view_logentry"} <= staff
    assert not {"change_storesettings", "delete_product", "change_stockmovement"} & staff
    assert {"change_storesettings", "change_deliveryzone"} <= admin
    assert not {"change_stockmovement", "delete_stockmovement", "add_stockmovement"} & admin
    assert not {"delete_storesettings", "delete_product"} & admin


def test_permission_sync_only_adds_and_keeps_manual_grants():
    from django.contrib.auth.models import Permission

    staff = Group.objects.get(name="Staff")
    extra = Permission.objects.get(codename="change_storesettings")
    staff.permissions.add(extra)
    sync_role_permissions()
    sync_role_permissions()
    assert staff.permissions.filter(pk=extra.pk).exists()


def test_price_change_is_audit_logged_with_actor():
    from auditlog.context import set_actor
    from auditlog.models import LogEntry

    from apps.accounts.tests.factories import UserFactory
    from apps.catalogue.tests.factories import ProductFactory

    product = ProductFactory(price_kes=100)
    staff = UserFactory(is_staff=True)
    with set_actor(staff):
        product.price_kes = 120
        product.save()
    entry = LogEntry.objects.get_for_object(product).filter(action=LogEntry.Action.UPDATE).get()
    assert entry.actor == staff
    assert entry.changes["price_kes"] == [100, 120]
    assert "updated_at" not in entry.changes
    assert entry.remote_addr is None


def test_stock_quantity_is_not_duplicated_in_the_audit_log():
    from auditlog.models import LogEntry

    from apps.catalogue.tests.factories import ProductFactory
    from apps.inventory import services

    product = ProductFactory()
    services.adjust_stock(product, 5)
    assert (
        not LogEntry.objects.get_for_object(product.stock_level)
        .filter(action=LogEntry.Action.UPDATE)
        .exists()
    )


def test_users_are_not_audit_logged():
    from auditlog.registry import auditlog

    from apps.accounts.models import User
    from apps.inventory.models import StockMovement

    assert not auditlog.contains(User)
    assert not auditlog.contains(StockMovement)

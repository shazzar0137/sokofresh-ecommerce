"""Django admin for the Phase 4 models: pages load, permissions, safe stock edits."""

import pytest
from django.conf import settings

from apps.catalogue.models import Product
from apps.catalogue.tests.factories import (
    CategoryFactory,
    DeliveryZoneFactory,
    MealKitItemFactory,
    ProductFactory,
    ProductImageFactory,
    SourceFactory,
)
from apps.inventory import services
from apps.inventory.models import StockMovement
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db

ADMIN = "/" + settings.ADMIN_URL


@pytest.fixture
def staff(admin_login, staff_user):
    return admin_login(staff_user)


@pytest.fixture
def boss(admin_login, admin_role_user):
    return admin_login(admin_role_user)


@pytest.fixture
def data():
    product = ProductFactory(price_kes=100, source=SourceFactory())
    ProductImageFactory(product=product)
    MealKitItemFactory(product=product)
    DeliveryZoneFactory()
    return product


PAGES = [
    "catalogue/category/",
    "catalogue/category/add/",
    "catalogue/source/",
    "catalogue/source/add/",
    "catalogue/product/",
    "catalogue/product/add/",
    "catalogue/mealkit/",
    "catalogue/mealkit/add/",
    "inventory/stocklevel/",
    "inventory/stockmovement/",
    "auditlog/logentry/",
]


@pytest.mark.parametrize("page", PAGES)
def test_staff_pages_load(staff, data, page):
    assert staff.get(f"{ADMIN}{page}").status_code == 200


def test_change_pages_load_for_staff(staff, data):
    level = data.stock_level
    kit = data.meal_kit_items.first().meal_kit
    for url in (
        f"{ADMIN}catalogue/product/{data.pk}/change/",
        f"{ADMIN}catalogue/category/{data.category.pk}/change/",
        f"{ADMIN}catalogue/source/{data.source.pk}/change/",
        f"{ADMIN}catalogue/mealkit/{kit.pk}/change/",
        f"{ADMIN}inventory/stocklevel/{level.pk}/change/",
    ):
        assert staff.get(url).status_code == 200, url


def test_product_list_search_and_filters(staff, data):
    ProductFactory(name_en="Tomatoes", name_sw="Nyanya")
    response = staff.get(f"{ADMIN}catalogue/product/", {"q": "nyanya"})
    assert list(response.context["cl"].result_list) == [Product.objects.get(name_en="Tomatoes")]
    response = staff.get(f"{ADMIN}catalogue/product/", {"is_active__exact": "1"})
    assert response.status_code == 200


def test_staff_can_add_a_product_with_prices_and_get_stock_row(staff):
    category = CategoryFactory()
    response = staff.post(
        f"{ADMIN}catalogue/product/add/",
        {
            "name_en": "Sukuma wiki",
            "name_sw": "Sukuma wiki",
            "slug": "sukuma-wiki",
            "category": category.pk,
            "is_active": "on",
            "price_kes": "30",
            "compare_at_price_kes": "50",
            "unit_label": "bunch",
            "sort_order": "0",
            "images-TOTAL_FORMS": "0",
            "images-INITIAL_FORMS": "0",
        },
    )
    assert response.status_code == 302, response.context["adminform"].form.errors
    product = Product.objects.get(slug="sukuma-wiki")
    assert product.discount_percent == 40
    assert product.stock_level.quantity_available == 0


def test_was_price_below_price_is_a_form_error(staff):
    category = CategoryFactory()
    response = staff.post(
        f"{ADMIN}catalogue/product/add/",
        {
            "name_en": "X",
            "slug": "x",
            "category": category.pk,
            "price_kes": "100",
            "compare_at_price_kes": "90",
            "unit_label": "1kg",
            "sort_order": "0",
            "images-TOTAL_FORMS": "0",
            "images-INITIAL_FORMS": "0",
        },
    )
    assert response.status_code == 200
    assert "compare_at_price_kes" in response.context["adminform"].form.errors


def test_slug_is_read_only_after_creation(staff, data):
    response = staff.get(f"{ADMIN}catalogue/product/{data.pk}/change/")
    assert "slug" not in response.context["adminform"].form.fields


def test_products_cannot_be_deleted_in_admin(boss, data):
    assert boss.get(f"{ADMIN}catalogue/product/{data.pk}/delete/").status_code == 403


def test_stock_set_and_adjust_through_admin_write_history(staff, staff_user, data):
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    response = staff.post(url, {"set_to": "12", "note": "Morning count", "low_stock_threshold": ""})
    assert response.status_code == 302
    response = staff.post(url, {"change_by": "-3", "note": "3 spoiled", "low_stock_threshold": "5"})
    assert response.status_code == 302
    data.stock_level.refresh_from_db()
    assert data.stock_level.quantity_available == 9
    assert data.stock_level.low_stock_threshold == 5
    movements = list(StockMovement.objects.filter(product=data).order_by("id"))
    assert [(m.reason, m.change, m.actor_id) for m in movements] == [
        ("daily_set", 12, staff_user.pk),
        ("adjustment", -3, staff_user.pk),
    ]


def test_shelf_count_in_admin_keeps_units_held_by_open_orders(staff, data):
    """Plan §5.2 item 5: staff count the shelf; held units are subtracted."""
    from apps.accounts.tests.factories import UserFactory
    from apps.inventory import services as stock
    from apps.orders.models import OrderReservation
    from apps.orders.tests.factories import make_order

    stock.set_stock(data, 10)
    reservation = OrderReservation.objects.create(
        order=make_order(UserFactory()), product=data, quantity=4
    )
    from django.db import transaction

    with transaction.atomic():
        stock.take_for_reservation(reservation, stock.lock_levels([data.pk])[data.pk])
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    page = staff.get(url).content.decode()
    assert "Counted on the shelf" in page and "6 sellable + 4 held" in page
    assert "4 confirmed" in page and "Count before packing" in page
    assert "Warning:" not in page  # nothing is being packed yet
    response = staff.post(url, {"set_to": "9", "note": "Evening count", "low_stock_threshold": ""})
    assert response.status_code == 302
    data.stock_level.refresh_from_db()
    assert data.stock_level.quantity_available == 5  # 9 on the shelf - 4 held
    response = staff.post(
        url, {"set_to": "3", "note": "Count", "low_stock_threshold": ""}, follow=True
    )
    assert "Nothing was saved" in response.content.decode()
    data.stock_level.refresh_from_db()
    assert data.stock_level.quantity_available == 5
    # Once the order is being packed, staff are warned the items may be off the shelf.
    from apps.orders.models import Order

    Order.objects.filter(pk=reservation.order_id).update(status="preparing")
    page = staff.get(url).content.decode()
    assert "4 being packed" in page and "Warning: 4 belong to orders being packed" in page


@pytest.mark.parametrize(
    ("post", "field"),
    [
        ({"set_to": "5", "change_by": "1", "note": "x"}, None),
        ({"change_by": "-1", "note": "x"}, "change_by"),  # stock is 0
        ({"set_to": "5"}, "note"),
        ({"change_by": "0", "note": "x"}, "change_by"),
        ({"set_to": "-1", "note": "x"}, "set_to"),
    ],
)
def test_invalid_stock_forms_are_refused(staff, data, post, field):
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    response = staff.post(url, {"low_stock_threshold": "", **post})
    assert response.status_code == 200
    errors = response.context["adminform"].form.errors
    assert (field in errors) if field else errors
    assert not StockMovement.objects.exists()


def test_stock_quantity_cannot_be_typed_over(staff, data):
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    staff.post(url, {"quantity_available": "999", "low_stock_threshold": ""})
    data.stock_level.refresh_from_db()
    assert data.stock_level.quantity_available == 0


def test_stock_rows_cannot_be_added_or_deleted(boss, data):
    assert boss.get(f"{ADMIN}inventory/stocklevel/add/").status_code == 403
    assert boss.get(f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/delete/").status_code == 403


def test_history_is_read_only_even_for_admins(boss, data):
    movement = services.adjust_stock(data, 4, note="delivery")
    assert boss.get(f"{ADMIN}inventory/stockmovement/add/").status_code == 403
    response = boss.post(
        f"{ADMIN}inventory/stockmovement/{movement.pk}/change/", {"note": "rewritten"}
    )
    assert response.status_code == 403
    assert boss.get(f"{ADMIN}inventory/stockmovement/{movement.pk}/delete/").status_code == 403


def test_staff_cannot_edit_store_settings_or_zones_but_can_view(staff, data):
    row = StoreSettings.load()
    url = f"{ADMIN}store/storesettings/{row.pk}/change/"
    response = staff.get(url)
    assert response.status_code == 200
    assert response.context["has_change_permission"] is False
    response = staff.post(url, {"store_name": "Hacked"})
    assert response.status_code == 403
    assert staff.get(f"{ADMIN}delivery/deliveryzone/add/").status_code == 403


def test_store_settings_list_redirects_to_the_single_row(boss):
    response = boss.get(f"{ADMIN}store/storesettings/")
    assert response.status_code == 302
    assert response["Location"].endswith(f"/{StoreSettings.load().pk}/change/")
    assert boss.get(f"{ADMIN}store/storesettings/add/").status_code == 403


def test_admin_role_can_edit_store_settings(boss):
    row = StoreSettings.load()
    response = boss.post(
        f"{ADMIN}store/storesettings/{row.pk}/change/",
        {
            "store_name": "SokoFresh",
            "free_delivery_threshold_kes": "1500",
            "low_stock_threshold": "10",
            "fast_radius_km": "42",
            "allow_pay_now": "on",
            "allow_pay_on_delivery": "",
            "payment_hold_minutes": "45",
            "max_open_orders": "5",
        },
    )
    assert response.status_code == 302, response.context["adminform"].form.errors
    row.refresh_from_db()
    assert (
        row.free_delivery_threshold_kes == 1500
        and row.allow_pay_now
        and not row.allow_pay_on_delivery
        and row.payment_hold_minutes == 45
    )


def test_admin_cannot_switch_off_both_payment_timings(boss):
    row = StoreSettings.load()
    response = boss.post(
        f"{ADMIN}store/storesettings/{row.pk}/change/",
        {"store_name": "SokoFresh", "low_stock_threshold": "0", "fast_radius_km": "42"},
    )
    assert response.status_code == 200
    assert "allow_pay_on_delivery" in response.context["adminform"].form.errors


def test_admin_can_add_a_zone(boss):
    response = boss.post(
        f"{ADMIN}delivery/deliveryzone/add/",
        {
            "name": "Kilimani",
            "slug": "kilimani",
            "county": "nairobi",
            "mode": "fast",
            "fee_kes": "150",
            "eta_min_minutes": "30",
            "eta_max_minutes": "60",
            "is_active": "on",
            "sort_order": "0",
        },
    )
    assert response.status_code == 302, response.context["adminform"].form.errors


def test_customers_and_riders_cannot_open_catalogue_admin(client, data):
    from django.contrib.auth.models import Group

    from apps.accounts.models import User

    rider = User.objects.create_user("0711000009")
    rider.groups.add(Group.objects.get(name="Rider"))
    client.force_login(rider)
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 302


def test_staff_only_supplier_contact_is_visible_in_admin(staff, data):
    response = staff.get(f"{ADMIN}catalogue/source/{data.source.pk}/change/")
    assert b"Staff only" in response.content


def test_price_edit_in_admin_is_audit_logged_with_the_staff_user(staff, staff_user, data):
    from auditlog.models import LogEntry

    response = staff.post(
        f"{ADMIN}catalogue/product/",
        {
            "form-TOTAL_FORMS": "1",
            "form-INITIAL_FORMS": "1",
            "form-0-id": str(data.pk),
            "form-0-price_kes": "120",
            "form-0-compare_at_price_kes": "",
            "form-0-is_active": "on",
            "_save": "Save",
        },
    )
    assert response.status_code == 302
    data.refresh_from_db()
    assert data.price_kes == 120
    entry = LogEntry.objects.get_for_object(data).filter(action=LogEntry.Action.UPDATE).latest("id")
    assert entry.actor == staff_user
    assert entry.changes["price_kes"] == [100, 120]
    assert entry.remote_addr is None


def test_api_requests_do_not_load_the_session(client, staff, data):
    """The audit middleware is limited to admin, so API responses stay cacheable."""
    response = staff.get("/api/v1/products")
    assert "Cookie" not in response.get("Vary", "")


# --- Review follow-up (QA-1 .. QA-17) ------------------------------------------------


@pytest.fixture
def root(admin_login, superuser):
    return admin_login(superuser)


@pytest.fixture(params=["boss", "root"])
def privileged(request):
    """Admin role and superuser: rules that must stop everyone are tested with both."""
    return request.getfixturevalue(request.param)


def test_rider_with_staff_flag_but_no_permissions_is_refused(admin_login, data):
    from django.contrib.auth.models import Group

    from apps.accounts.models import User

    rider = User.objects.create_user(
        "0711000009", password="a-long-staff-password-1", is_staff=True
    )
    rider.groups.add(Group.objects.get_or_create(name="Rider")[0])
    client = admin_login(rider)
    for page in ("catalogue/product/", "inventory/stocklevel/", "store/storesettings/"):
        assert client.get(f"{ADMIN}{page}").status_code == 403, page


def test_customer_cannot_sign_in_to_admin(client, data):
    from apps.accounts.models import User

    User.objects.create_user("0711000010", password="a-long-staff-password-1")
    response = client.post(
        f"{ADMIN}login/", {"username": "+254711000010", "password": "a-long-staff-password-1"}
    )
    assert response.status_code == 200  # the form again, with an error
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 302


def test_staff_without_a_group_is_refused(admin_login, data):
    from apps.accounts.models import User

    user = User.objects.create_user("0711000011", password="a-long-staff-password-1", is_staff=True)
    client = admin_login(user)
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 403


def test_history_is_read_only_for_everyone(privileged, data):
    movement = services.adjust_stock(data, 4, note="delivery")
    assert privileged.get(f"{ADMIN}inventory/stockmovement/add/").status_code == 403
    url = f"{ADMIN}inventory/stockmovement/{movement.pk}/"
    assert privileged.post(f"{url}change/", {"note": "x"}).status_code == 403
    assert privileged.post(f"{url}delete/", {"post": "yes"}).status_code == 403
    assert StockMovement.objects.get(pk=movement.pk).note == "delivery"


def test_products_stock_rows_and_settings_cannot_be_deleted_by_anyone(privileged, data):
    row = StoreSettings.load()
    for url in (
        f"catalogue/product/{data.pk}/delete/",
        f"inventory/stocklevel/{data.stock_level.pk}/delete/",
        "inventory/stocklevel/add/",
        f"store/storesettings/{row.pk}/delete/",
        "store/storesettings/add/",
    ):
        assert privileged.post(f"{ADMIN}{url}", {"post": "yes"}).status_code == 403, url
    assert Product.objects.filter(pk=data.pk).exists()


def test_post_migrate_gives_roles_their_permissions(db):
    """Without calling sync_role_permissions: migrate itself must have run it (QA-3)."""
    from django.contrib.auth.models import Group

    staff = set(Group.objects.get(name="Staff").permissions.values_list("codename", flat=True))
    assert {"change_product", "change_stocklevel", "view_logentry"} <= staff


@pytest.mark.parametrize(
    "url",
    [
        "catalogue/category/{category}/delete/",
        "catalogue/source/{source}/delete/",
        "catalogue/mealkit/{kit}/delete/",
        "delivery/deliveryzone/{zone}/delete/",
    ],
)
def test_staff_cannot_delete(staff, data, url):
    from apps.catalogue.models import MealKit
    from apps.delivery.models import DeliveryZone

    ids = {
        "category": data.category.pk,
        "source": data.source.pk,
        "kit": MealKit.objects.first().pk,
        "zone": DeliveryZone.objects.first().pk,
    }
    assert staff.post(f"{ADMIN}{url.format(**ids)}", {"post": "yes"}).status_code == 403


def test_staff_cannot_change_a_zone(staff, data):
    from apps.delivery.models import DeliveryZone

    zone = DeliveryZone.objects.first()
    response = staff.post(f"{ADMIN}delivery/deliveryzone/{zone.pk}/change/", {"fee_kes": "1"})
    assert response.status_code == 403
    zone.refresh_from_db()
    assert zone.fee_kes == 150


def test_category_with_products_cannot_be_deleted_but_an_empty_one_can(boss, data):
    assert boss.get(f"{ADMIN}catalogue/category/{data.category.pk}/delete/").status_code == 403
    empty = CategoryFactory()
    response = boss.post(f"{ADMIN}catalogue/category/{empty.pk}/delete/", {"post": "yes"})
    assert response.status_code == 302
    from apps.catalogue.models import Category

    assert not Category.objects.filter(pk=empty.pk).exists()


def test_add_or_remove_needs_a_reason(staff, data):
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    response = staff.post(url, {"change_by": "5", "low_stock_threshold": ""})
    assert response.status_code == 200
    assert "note" in response.context["adminform"].form.errors


def test_stock_race_in_admin_saves_nothing_and_says_so(staff, data, monkeypatch):
    """QA-4: stock changed by someone else between the form check and the save."""
    services.set_stock(data, 3)

    def raced(*args, **kwargs):
        raise services.StockError("Only 0 in stock; cannot remove 2.", "negative_stock")

    monkeypatch.setattr(services, "adjust_stock", raced)
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    response = staff.post(
        url, {"change_by": "-2", "note": "sold", "low_stock_threshold": "7"}, follow=True
    )
    texts = [str(m) for m in response.context["messages"]]
    assert any("Nothing was saved" in t for t in texts)
    assert not any("successfully" in t for t in texts)
    data.stock_level.refresh_from_db()
    assert data.stock_level.low_stock_threshold is None
    assert data.stock_level.quantity_available == 3


def test_typing_over_the_quantity_is_ignored_and_redirects(staff, data):
    url = f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/"
    response = staff.post(url, {"quantity_available": "999", "low_stock_threshold": ""})
    assert response.status_code == 302
    data.stock_level.refresh_from_db()
    assert data.stock_level.quantity_available == 0


def test_zone_and_settings_pages_load(boss, data):
    from apps.delivery.models import DeliveryZone

    zone = DeliveryZone.objects.first()
    for url in (
        "delivery/deliveryzone/",
        f"delivery/deliveryzone/{zone.pk}/change/",
        f"store/storesettings/{StoreSettings.load().pk}/change/",
    ):
        response = boss.get(f"{ADMIN}{url}")
        assert response.status_code == 200, url


@pytest.mark.parametrize(
    ("price", "was", "field"),
    [
        ("100", "100", "compare_at_price_kes"),
        ("100", "90", "compare_at_price_kes"),
        ("0", "", "price_kes"),
        ("-1", "", "price_kes"),
    ],
)
def test_list_edit_refuses_bad_prices(staff, data, price, was, field):
    response = staff.post(
        f"{ADMIN}catalogue/product/",
        {
            "form-TOTAL_FORMS": "1",
            "form-INITIAL_FORMS": "1",
            "form-0-id": str(data.pk),
            "form-0-price_kes": price,
            "form-0-compare_at_price_kes": was,
            "form-0-is_active": "on",
            "_save": "Save",
        },
    )
    assert response.status_code == 200
    assert field in response.context["cl"].formset.forms[0].errors
    data.refresh_from_db()
    assert data.price_kes == 100


def test_mark_as_real_removes_the_demo_flag(boss):
    product = ProductFactory()
    Product.objects.filter(pk=product.pk).update(is_demo=True)
    response = boss.post(
        f"{ADMIN}catalogue/product/",
        {"action": "mark_as_real", "_selected_action": [product.pk]},
    )
    assert response.status_code == 302
    product.refresh_from_db()
    assert product.is_demo is False


def test_audit_log_search_works(staff, data):
    """BSEC-5: any search used to give HTTP 500 (unknown first_name/last_name)."""
    for term in ["Tomatoes", "0712", "anything"]:
        response = staff.get(f"{ADMIN}auditlog/logentry/", {"q": term})
        assert response.status_code == 200, term


def test_audit_log_shows_staff_only_models_they_may_view(staff, staff_user, data):
    """SEC-7: history of a model Staff cannot view is hidden from them."""
    from auditlog.models import LogEntry
    from django.contrib.auth.models import Group, Permission

    response = staff.get(f"{ADMIN}auditlog/logentry/")
    visible = {e.content_type.model for e in response.context["cl"].result_list}
    assert "product" in visible
    staff_group = Group.objects.get(name="Staff")
    staff_group.permissions.remove(Permission.objects.get(codename="view_product"))
    staff_user = type(staff_user).objects.get(pk=staff_user.pk)  # drop the permission cache
    response = staff.get(f"{ADMIN}auditlog/logentry/")
    visible = {e.content_type.model for e in response.context["cl"].result_list}
    assert "product" not in visible
    assert LogEntry.objects.filter(content_type__model="product").exists()


def test_staff_cannot_mark_zones_as_real_and_changes_are_logged(staff_user, admin_role_user, data):
    """RR-3: the action needs change permission and is recorded."""
    from django.contrib.admin.models import LogEntry as AdminLog
    from django.test import Client

    from apps.delivery.models import DeliveryZone

    def login(user):
        from conftest import staff_sign_in

        client = Client()
        assert staff_sign_in(client, user).status_code == 302
        return client

    staff, boss = login(staff_user), login(admin_role_user)

    zone = DeliveryZone.objects.first()
    DeliveryZone.objects.filter(pk=zone.pk).update(is_demo=True)
    staff.post(
        f"{ADMIN}delivery/deliveryzone/",
        {"action": "mark_as_real", "_selected_action": [zone.pk]},
    )
    zone.refresh_from_db()
    assert zone.is_demo is True
    boss.post(
        f"{ADMIN}delivery/deliveryzone/",
        {"action": "mark_as_real", "_selected_action": [zone.pk]},
    )
    zone.refresh_from_db()
    assert zone.is_demo is False
    assert AdminLog.objects.filter(object_id=str(zone.pk)).exists()


def test_stock_race_writes_no_admin_history(staff, data, monkeypatch):
    """RR-7: nothing saved, so no "Changed" entry in the admin history."""
    from django.contrib.admin.models import LogEntry as AdminLog

    def raced(*args, **kwargs):
        raise services.StockError("Only 0 in stock; cannot remove 2.", "negative_stock")

    monkeypatch.setattr(services, "adjust_stock", raced)
    services.set_stock(data, 3)
    before = AdminLog.objects.count()
    staff.post(
        f"{ADMIN}inventory/stocklevel/{data.stock_level.pk}/change/",
        {"change_by": "-2", "note": "sold", "low_stock_threshold": ""},
    )
    assert AdminLog.objects.count() == before


def test_address_audit_entries_are_visible_without_the_address_permission(staff, staff_user):
    """D-098 + review M1: Staff no longer hold delivery.view_address, yet the
    address audit entries (actor, time, id only) still show in the audit log."""
    from apps.accounts.tests.factories import UserFactory
    from apps.delivery.services import audit_address
    from apps.orders.tests.factories import make_address

    customer = UserFactory()
    address = make_address(customer)
    audit_address(address, customer, "create")
    staff_user = type(staff_user).objects.get(pk=staff_user.pk)
    assert not staff_user.has_perm("delivery.view_address")
    response = staff.get(f"{ADMIN}auditlog/logentry/")
    reprs = {e.object_repr for e in response.context["cl"].result_list}
    assert f"Address {address.public_id}" in reprs

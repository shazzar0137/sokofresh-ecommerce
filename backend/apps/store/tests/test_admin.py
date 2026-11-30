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
        },
    )
    assert response.status_code == 302, response.context["adminform"].form.errors
    row.refresh_from_db()
    assert (
        row.free_delivery_threshold_kes == 1500
        and row.allow_pay_now
        and not row.allow_pay_on_delivery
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

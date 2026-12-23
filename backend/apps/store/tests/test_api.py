"""GET /api/v1/store-settings."""

from decimal import Decimal

import pytest

from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db


def test_defaults_without_any_configuration(client):
    body = client.get("/api/v1/store-settings").json()
    assert body == {
        "store_name": "SokoFresh",
        "tagline": None,
        "support_phone": None,
        "whatsapp_phone": None,
        "support_email": None,
        "opening_hours": None,
        "announcement": None,
        "hero_heading": None,
        "hero_subheading": None,
        "free_delivery_threshold_kes": None,
        "allow_pay_now": True,
        "allow_pay_on_delivery": True,
        "payment_hold_minutes": 30,
        "has_demo_data": False,
    }


def test_configured_values_and_no_private_fields(client):
    row = StoreSettings.load()
    row.free_delivery_threshold_kes = 1500
    row.announcement_text = "Free delivery over KES 1,500"
    row.announcement_is_active = True
    row.support_phone = "+254700000000"
    row.dispatch_latitude = Decimal("-1.283333")
    row.dispatch_longitude = Decimal("36.816667")
    row.low_stock_threshold = 7
    row.allow_pay_now = False
    row.save()
    response = client.get("/api/v1/store-settings")
    body = response.json()
    assert body["free_delivery_threshold_kes"] == 1500
    assert body["announcement"] == "Free delivery over KES 1,500"
    assert body["allow_pay_now"] is False
    text = response.content.decode()
    for private in ("dispatch", "36.816", "fast_radius", "low_stock", "singleton"):
        assert private not in text


def test_announcement_switched_off_is_null(client):
    row = StoreSettings.load()
    row.announcement_text = "Draft message"
    row.save()
    assert client.get("/api/v1/store-settings").json()["announcement"] is None


@pytest.mark.parametrize("kind", ["product", "kit", "zone"])
def test_has_demo_data_follows_active_demo_records(client, kind):
    """FB-2: the storefront's demo notice comes from this flag."""
    from apps.catalogue.tests.factories import (
        DeliveryZoneFactory,
        MealKitFactory,
        ProductFactory,
    )

    factory = {"product": ProductFactory, "kit": MealKitFactory, "zone": DeliveryZoneFactory}[kind]
    ProductFactory()  # a real product does not count
    assert client.get("/api/v1/store-settings").json()["has_demo_data"] is False
    record = factory(is_demo=True)
    if kind == "kit":  # an empty kit is not public (catalogue rule)
        from apps.catalogue.tests.factories import MealKitItemFactory

        MealKitItemFactory(meal_kit=record)
    assert client.get("/api/v1/store-settings").json()["has_demo_data"] is True
    record.is_active = False  # what `seed_demo_catalogue --remove` does
    record.save()
    assert client.get("/api/v1/store-settings").json()["has_demo_data"] is False


def _demo_flag(client):
    return client.get("/api/v1/store-settings").json()["has_demo_data"]


def test_demo_product_in_hidden_category_does_not_count(client):
    """A demo product nobody can see (its category is hidden) must not switch
    on the storefront's demo notice (review §18, PR #8 Graphify comment)."""
    from apps.catalogue.tests.factories import CategoryFactory, ProductFactory

    hidden = CategoryFactory(is_active=False)
    product = ProductFactory(is_demo=True, category=hidden)
    assert _demo_flag(client) is False
    hidden.is_active = True
    hidden.save()
    assert _demo_flag(client) is True
    product.is_active = False
    product.save()
    assert _demo_flag(client) is False


def test_demo_kit_hidden_by_its_items_does_not_count(client):
    """A demo kit is public only when it has items and none of them is hidden,
    exactly as GET /meal-kits shows it."""
    from apps.catalogue.tests.factories import (
        CategoryFactory,
        MealKitFactory,
        MealKitItemFactory,
        ProductFactory,
    )

    kit = MealKitFactory(is_demo=True)
    assert _demo_flag(client) is False  # no items: not listed
    hidden_cat = CategoryFactory(is_active=False)
    MealKitItemFactory(meal_kit=kit, product=ProductFactory())
    hidden_item = MealKitItemFactory(meal_kit=kit, product=ProductFactory(category=hidden_cat))
    assert _demo_flag(client) is False  # one item in a hidden category hides the kit
    hidden_cat.is_active = True
    hidden_cat.save()
    assert _demo_flag(client) is True
    hidden_item.product.is_active = False
    hidden_item.product.save()
    assert _demo_flag(client) is False  # an inactive item hides it too


def test_demo_flag_matches_what_the_public_lists_show(client):
    """The flag is true exactly when a demo record appears in a public list."""
    from apps.catalogue.tests.factories import CategoryFactory, MealKitItemFactory, ProductFactory

    ProductFactory(is_demo=True, category=CategoryFactory(is_active=False))
    MealKitItemFactory(meal_kit__is_demo=True, product=ProductFactory(is_active=False))
    listed = [p["is_demo"] for p in client.get("/api/v1/products").json()["results"]]
    listed += [k["is_demo"] for k in client.get("/api/v1/meal-kits").json()["results"]]
    assert any(listed) is _demo_flag(client) is False

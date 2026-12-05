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
    assert client.get("/api/v1/store-settings").json()["has_demo_data"] is True
    record.is_active = False  # what `seed_demo_catalogue --remove` does
    record.save()
    assert client.get("/api/v1/store-settings").json()["has_demo_data"] is False

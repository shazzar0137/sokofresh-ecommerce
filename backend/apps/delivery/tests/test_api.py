"""GET /api/v1/delivery-zones."""

import pytest

from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db


def test_active_zones_in_order_with_effective_threshold(client):
    row = StoreSettings.load()
    row.free_delivery_threshold_kes = 1500
    row.save()
    DeliveryZoneFactory(slug="kiambu-road", name="Kiambu Road", county="kiambu", sort_order=2)
    DeliveryZoneFactory(
        slug="kilimani",
        name="Kilimani",
        mode="fast",
        fee_kes=150,
        eta_min_minutes=30,
        eta_max_minutes=60,
        free_delivery_threshold_kes=2000,
        coverage_description="Kilimani, Kileleshwa",
        sort_order=1,
    )
    DeliveryZoneFactory(slug="closed", is_active=False)
    body = client.get("/api/v1/delivery-zones").json()
    assert [z["slug"] for z in body] == ["kilimani", "kiambu-road"]
    assert body[0] == {
        "slug": "kilimani",
        "name": "Kilimani",
        "county": "nairobi",
        "coverage_description": "Kilimani, Kileleshwa",
        "mode": "fast",
        "fee_kes": 150,
        "free_delivery_threshold_kes": 2000,
        "eta_min_minutes": 30,
        "eta_max_minutes": 60,
        "is_demo": False,
    }
    assert body[1]["free_delivery_threshold_kes"] == 1500  # store default
    assert body[1]["coverage_description"] is None
    assert body[1]["eta_min_minutes"] is None


def test_no_free_delivery_anywhere_is_null(client):
    DeliveryZoneFactory()
    assert client.get("/api/v1/delivery-zones").json()[0]["free_delivery_threshold_kes"] is None

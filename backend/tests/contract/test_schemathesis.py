"""Property-based API tests generated from the committed contract (Schemathesis).

ADR-0010 / ADR-0014 item 10: Schemathesis arrives with the first real endpoints
(Phase 4). It reads shared/contracts/openapi.yaml, generates many valid and
invalid requests for every operation, sends them to the Django app in-process
(WSGI, no network), and checks that each response matches the contract: status
code documented, body shape, content type, and no server errors.
"""

import pytest
import schemathesis
from django.core.wsgi import get_wsgi_application
from hypothesis import HealthCheck, settings

from apps.catalogue.tests.factories import (
    CategoryFactory,
    DeliveryZoneFactory,
    MealKitItemFactory,
    ProductFactory,
    ProductImageFactory,
    SourceFactory,
)
from apps.inventory import services
from conftest import REPO_DIR

CONTRACT = REPO_DIR / "shared" / "contracts" / "openapi.yaml"

schema = schemathesis.openapi.from_path(CONTRACT)
schema.app = get_wsgi_application()


@pytest.fixture
def _keep_test_connection():
    """Like Django's test client: requests must not close the test's DB connection."""
    from django.core.signals import request_finished, request_started
    from django.db import close_old_connections

    request_started.disconnect(close_old_connections)
    request_finished.disconnect(close_old_connections)
    yield
    request_started.connect(close_old_connections)
    request_finished.connect(close_old_connections)


@pytest.fixture
def catalogue_data(db, monkeypatch, _keep_test_connection):
    # Generated tests send hundreds of requests; lift the per-IP limit for them.
    from rest_framework.throttling import SimpleRateThrottle

    from apps.core.public_api import AtomicRateThrottle

    monkeypatch.setattr(SimpleRateThrottle, "allow_request", lambda self, request, view: True)
    monkeypatch.setattr(AtomicRateThrottle, "allow_request", lambda self, request, view: True)
    category = CategoryFactory(slug="mboga")
    product = ProductFactory(
        slug="sukuma-wiki", category=category, source=SourceFactory(), compare_at_price_kes=150
    )
    ProductImageFactory(product=product)
    services.set_stock(product, 4)
    MealKitItemFactory(meal_kit__slug="ugali-na-sukuma", product=product, quantity=2)
    DeliveryZoneFactory(slug="kilimani", mode="fast", eta_min_minutes=30, eta_max_minutes=60)
    # Other shapes: no source, no image, low and out of stock, unavailable kit.
    bare = ProductFactory(slug="bare", category=category, name_sw="", origin_label="")
    services.set_stock(ProductFactory(slug="low", category=category), 1)
    MealKitItemFactory(meal_kit__slug="short-kit", product=bare, quantity=3)
    DeliveryZoneFactory(slug="ruaka", county="kiambu")
    return product


VARIANTS = [
    ("/api/v1/products/{slug}", "sukuma-wiki"),
    ("/api/v1/products/{slug}", "bare"),
    ("/api/v1/products/{slug}", "low"),
    ("/api/v1/meal-kits/{slug}", "ugali-na-sukuma"),
    ("/api/v1/meal-kits/{slug}", "short-kit"),
]


@pytest.mark.django_db
@pytest.mark.parametrize(("path", "slug"), VARIANTS)
def test_detail_shapes_match_the_contract(catalogue_data, path, slug):
    """Review API-13: generated cases mostly hit 404, so check each shape directly."""
    from werkzeug.test import Client as WsgiClient

    from apps.store.models import StoreSettings

    StoreSettings.objects.update(low_stock_threshold=5)
    response = WsgiClient(schema.app).get(path.format(slug=slug), headers={"Host": "localhost"})
    assert response.status_code == 200
    schema[path]["GET"].validate_response(response)


@pytest.mark.django_db
@schema.parametrize()
@settings(
    # Fixed seed so CI is repeatable; raise max_examples locally to explore more.
    derandomize=True,
    database=None,
    max_examples=50,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture, HealthCheck.too_slow],
)
def test_api_matches_its_contract(case, catalogue_data):
    case.call_and_validate()

"""Contract v0.4.0 draft: the checkout endpoints exist, need sign-in and CSRF,
and answer 501 `not_implemented` until they are built (docs/PHASE_6_PLAN.md §6)."""

import uuid

import pytest
from django.db import IntegrityError, transaction
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db

ADDRESS = f"/api/v1/addresses/{uuid.uuid4()}"
ENDPOINTS = [
    ("get", "/api/v1/addresses"),
    ("post", "/api/v1/addresses"),
    ("patch", ADDRESS),
    ("delete", ADDRESS),
    ("post", "/api/v1/delivery/quote"),
    ("get", "/api/v1/delivery/slots?zone=kilimani"),
    ("get", "/api/v1/orders"),
    ("post", "/api/v1/orders"),
    ("get", "/api/v1/orders/SF-7K3M9QX2"),
]
WRITES = [(m, p) for m, p in ENDPOINTS if m != "get"]


def _call(client, method, path, **extra):
    return getattr(client, method)(path, {}, content_type="application/json", **extra)


@pytest.mark.parametrize(("method", "path"), ENDPOINTS)
def test_checkout_endpoints_need_sign_in(method, path):
    response = _call(Client(), method, path)
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


@pytest.mark.parametrize(("method", "path"), ENDPOINTS)
def test_every_checkout_endpoint_is_built(client, method, path):
    """Milestone 7: no v0.4.0 endpoint answers 501 any more."""
    client.force_login(UserFactory())
    response = _call(client, method, path, HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()))
    assert response.status_code != 501, response.content
    assert response.status_code < 500, response.content  # QA L1: not a crash either


@pytest.mark.parametrize(("method", "path"), WRITES)
def test_checkout_writes_need_csrf(method, path):
    client = Client(enforce_csrf_checks=True)
    client.force_login(UserFactory())
    response = _call(client, method, path)
    assert response.status_code == 403
    assert response.json()["code"] == "csrf_failed"


def test_store_settings_publish_the_payment_hold(client):
    body = client.get("/api/v1/store-settings").json()
    assert body["payment_hold_minutes"] == 30


@pytest.mark.parametrize("minutes", [9, 121])
def test_payment_hold_outside_10_to_120_is_refused_by_the_database(minutes):
    settings_row = StoreSettings.current()
    with pytest.raises(IntegrityError), transaction.atomic():
        StoreSettings.objects.filter(pk=settings_row.pk).update(payment_hold_minutes=minutes)


@pytest.mark.parametrize("minutes", [10, 120])
def test_payment_hold_boundaries_are_allowed(minutes):
    settings_row = StoreSettings.current()
    StoreSettings.objects.filter(pk=settings_row.pk).update(payment_hold_minutes=minutes)
    settings_row.refresh_from_db()
    assert settings_row.payment_hold_minutes == minutes


@pytest.mark.parametrize(
    ("method", "path", "scope"),
    [
        ("post", "/api/v1/addresses", "address_write"),
        ("patch", ADDRESS, "address_write"),
        ("delete", ADDRESS, "address_write"),
        ("post", "/api/v1/delivery/quote", "delivery_quote"),
        ("post", "/api/v1/orders", "order_place"),  # review SEC-101: orders hold stock
    ],
)
def test_google_calling_endpoints_have_a_per_customer_limit(client, settings, method, path, scope):
    """v0.4.0 review: address saves and the quote call Google, so each customer's
    use is bounded (429 rate_limited)."""
    from rest_framework.throttling import SimpleRateThrottle

    rates = {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], scope: "2/hour"}
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "DEFAULT_THROTTLE_RATES": rates}
    original = SimpleRateThrottle.THROTTLE_RATES
    SimpleRateThrottle.THROTTLE_RATES = rates
    try:
        client.force_login(UserFactory())
        codes = [_call(client, method, path).status_code for _ in range(3)]
        assert 429 not in codes[:2] and codes[2] == 429
        assert _call(client, method, path).json()["code"] == "rate_limited"
        # Another customer has their own allowance.
        other = Client()
        other.force_login(UserFactory())
        assert _call(other, method, path).status_code != 429
    finally:
        SimpleRateThrottle.THROTTLE_RATES = original


def test_reading_addresses_does_not_use_the_save_limit(client, settings):
    from rest_framework.throttling import SimpleRateThrottle

    rates = {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], "address_write": "1/hour"}
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "DEFAULT_THROTTLE_RATES": rates}
    original = SimpleRateThrottle.THROTTLE_RATES
    SimpleRateThrottle.THROTTLE_RATES = rates
    try:
        client.force_login(UserFactory())
        assert [client.get("/api/v1/addresses").status_code for _ in range(3)] == [200] * 3
    finally:
        SimpleRateThrottle.THROTTLE_RATES = original


def test_reading_orders_does_not_use_the_order_limit(client, settings):
    from rest_framework.throttling import SimpleRateThrottle

    rates = {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], "order_place": "1/hour"}
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "DEFAULT_THROTTLE_RATES": rates}
    original = SimpleRateThrottle.THROTTLE_RATES
    SimpleRateThrottle.THROTTLE_RATES = rates
    try:
        client.force_login(UserFactory())
        assert [client.get("/api/v1/orders").status_code for _ in range(3)] == [200] * 3
    finally:
        SimpleRateThrottle.THROTTLE_RATES = original


def test_contract_v041_has_no_501_and_the_agreed_quote_answers():
    """D-099: v0.4.1 drops 501 from every checkout operation (the code stays in the
    enum), and the quote documents 400 basket_empty and 422 address_outside_zone."""
    from pathlib import Path

    import yaml
    from django.conf import settings as django_settings

    contract = yaml.safe_load(
        (Path(django_settings.BASE_DIR).parent / "shared/contracts/openapi.yaml").read_text()
    )
    assert contract["info"]["version"] == "0.5.0"  # v0.5.0 (Phase 7) keeps all of this
    checkout = [
        operation
        for path, item in contract["paths"].items()
        if path.startswith(("/api/v1/addresses", "/api/v1/delivery/", "/api/v1/orders"))
        and not path.endswith("/payments")  # Phase 7 B1: 501 until built
        for operation in item.values()
        if isinstance(operation, dict) and "responses" in operation
    ]
    assert len(checkout) == 9
    assert all("501" not in operation["responses"] for operation in checkout)
    quote = contract["paths"]["/api/v1/delivery/quote"]["post"]["responses"]
    assert {"400", "422", "409"} <= set(quote)
    code_enum = contract["components"]["schemas"]["ProblemDetail"]["properties"]["code"]["enum"]
    assert "not_implemented" in code_enum and "too_many_open_orders" in code_enum

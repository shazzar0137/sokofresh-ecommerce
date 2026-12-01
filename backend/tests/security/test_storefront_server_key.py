"""D-061 (KI-022): the storefront's own server gets its own catalogue rate limit.

Phase 4 integration review PERF-2: every server-rendered page shared one
per-IP bucket, so one visitor sending ~600 distinct searches a minute made
every section of every page fail for everyone. Calls that carry the shared
storefront key now count against their own bucket; visitors keep theirs.
"""

import pytest
from django.test import override_settings
from rest_framework.throttling import SimpleRateThrottle

from apps.core.models import RateLimitCounter

pytestmark = pytest.mark.django_db

API = "/api/v1"
KEY = "storefront-server-key-for-tests-0123456789"
HEADER = "HTTP_X_SOKOFRESH_STOREFRONT_KEY"


@pytest.fixture
def low_rates(monkeypatch):
    monkeypatch.setattr(
        SimpleRateThrottle,
        "THROTTLE_RATES",
        {
            **SimpleRateThrottle.THROTTLE_RATES,
            "catalogue": "2/min",
            "catalogue_storefront": "3/min",
        },
    )


def _statuses(client, n, **headers):
    return [client.get(f"{API}/categories", **headers).status_code for _ in range(n)]


@override_settings(STOREFRONT_SERVER_KEY=KEY)
def test_visitors_using_up_their_limit_do_not_block_the_storefront_server(client, low_rates):
    assert _statuses(client, 3) == [200, 200, 429]  # a visitor from the server's own IP
    assert _statuses(client, 3, **{HEADER: KEY}) == [200, 200, 200]
    assert _statuses(client, 1, **{HEADER: KEY}) == [429]  # its own, separate limit
    keys = set(RateLimitCounter.objects.values_list("key", flat=True))
    assert keys == {"catalogue:127.0.0.1", "catalogue_storefront:server"}


@override_settings(STOREFRONT_SERVER_KEY=KEY)
def test_the_storefront_bucket_is_shared_whatever_ip_the_server_calls_from(client, low_rates):
    assert _statuses(client, 2, **{HEADER: KEY, "REMOTE_ADDR": "10.0.0.2"}) == [200, 200]
    assert _statuses(client, 2, **{HEADER: KEY, "REMOTE_ADDR": "10.0.0.3"}) == [200, 429]


@override_settings(STOREFRONT_SERVER_KEY=KEY)
@pytest.mark.parametrize("sent", ["", "wrong", KEY[:-1], KEY + "x", KEY.upper()])
def test_a_wrong_key_counts_as_a_visitor(client, low_rates, sent):
    assert _statuses(client, 3, **{HEADER: sent}) == [200, 200, 429]


@override_settings(STOREFRONT_SERVER_KEY="")
def test_without_a_configured_key_nobody_is_the_storefront_server(client, low_rates):
    assert _statuses(client, 3, **{HEADER: ""}) == [200, 200, 429]


def test_wrong_key_is_logged_without_its_value(client, settings, caplog):
    """A mismatched key is visible in the logs, but its value never is (RR-2)."""
    settings.STOREFRONT_SERVER_KEY = "x" * 40
    with caplog.at_level("WARNING", logger="apps.core.public_api"):
        client.get("/api/v1/categories", HTTP_X_SOKOFRESH_STOREFRONT_KEY="wrong-key-value")
    assert "storefront key header present but not accepted" in caplog.text
    assert "wrong-key-value" not in caplog.text

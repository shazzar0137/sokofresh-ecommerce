"""Shared pytest fixtures for the whole backend."""

import json
from pathlib import Path

import pytest

REPO_DIR = Path(__file__).resolve().parent.parent
SHARED_FIXTURES = REPO_DIR / "shared" / "test-fixtures"


@pytest.fixture(scope="session")
def phone_numbers() -> dict:
    """The shared phone-number list in shared/test-fixtures/ (ADR-0011 item 11)."""
    return json.loads((SHARED_FIXTURES / "phone-numbers.json").read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def _clear_sms_outbox():
    """Each test starts with an empty in-memory SMS outbox."""
    from apps.notifications import sms

    sms.outbox.clear()
    yield
    sms.outbox.clear()


@pytest.fixture(autouse=True)
def _turnstile_passes(request, monkeypatch):
    """Turnstile is a Cloudflare network call: tests pass it by default.

    Tests of the Turnstile check itself use ``@pytest.mark.real_turnstile`` and
    stub Cloudflare with respx; no test reaches the real service.
    """
    if request.node.get_closest_marker("real_turnstile"):
        # A made-up secret that is not one of Cloudflare's test keys, so the
        # code really calls siteverify (stubbed with respx by the test).
        settings = request.getfixturevalue("settings")
        settings.TURNSTILE_SECRET_KEY = "0x-fake-secret-not-real"  # noqa: S105
        return
    from apps.accounts import turnstile

    monkeypatch.setattr(turnstile, "verify", lambda token, remote_ip=None: True)


@pytest.fixture(autouse=True)
def _rate_limit_clock_away_from_window_edges(monkeypatch):
    """Fixed-window counters reset at window edges (every 60/600/3600 s since the
    epoch). A test that straddled an edge saw its count reset and failed now and
    then (re-review RR-3). Rate-limit windows therefore see a fixed time: 30 s
    after today's UTC midnight, the start of every window length in use."""
    from datetime import UTC, datetime, time

    from apps.core import ratelimit

    fixed = datetime.combine(datetime.now(UTC).date(), time(0, 0, 30), tzinfo=UTC)
    assert fixed.timestamp() % 86_400 == 30
    monkeypatch.setattr(ratelimit, "_now", lambda: fixed)


@pytest.fixture(autouse=True)
def _clear_cache(request):
    """Rate-limit counters live in the (database) cache; reset them between tests.

    Only for tests that use the test database: otherwise no test database exists
    and clearing would hit the real DATABASE_URL (re-review finding RQA-1).
    """
    uses_db = request.node.get_closest_marker("django_db") or {
        "db",
        "transactional_db",
        "django_db_reset_sequences",
    } & set(request.fixturenames)
    if not uses_db:
        yield
        return
    from django.core.cache import cache

    request.getfixturevalue("db")
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def api_client():
    from rest_framework.test import APIClient

    return APIClient()


@pytest.fixture(autouse=True)
def _media_in_tmp(settings, tmp_path):
    """Uploaded test images go to a temporary folder, never to backend/media."""
    settings.MEDIA_ROOT = tmp_path / "media"


@pytest.fixture
def admin_login(client):
    """Sign a user in the way staff really do: the admin login page with a password.

    Usage: ``admin_login(user)`` where the user has a usable password
    ``"a-long-staff-password-1"``. Returns the signed-in test client.
    """
    from django.conf import settings

    def _login(user):
        response = client.post(
            f"/{settings.ADMIN_URL}login/",
            {"username": user.phone, "password": "a-long-staff-password-1"},
        )
        assert response.status_code == 302, response.content[:300]
        return client

    return _login


@pytest.fixture
def staff_user(db):
    """A user in the Staff group (not a superuser) with an admin password."""
    from django.contrib.auth.models import Group

    from apps.accounts.models import User
    from apps.store.permissions import sync_role_permissions

    sync_role_permissions()
    user = User.objects.create_user(
        "0711000001", password="a-long-staff-password-1", is_staff=True, full_name="Staff One"
    )
    # get_or_create: a transactional test's flush removes the migration's groups (QA-7).
    group, _ = Group.objects.get_or_create(name="Staff")
    sync_role_permissions()
    user.groups.add(group)
    return user


@pytest.fixture
def admin_role_user(db):
    """A user in the Admin group (not a superuser)."""
    from django.contrib.auth.models import Group

    from apps.accounts.models import User
    from apps.store.permissions import sync_role_permissions

    sync_role_permissions()
    user = User.objects.create_user(
        "0711000002", password="a-long-staff-password-1", is_staff=True, full_name="Admin One"
    )
    group, _ = Group.objects.get_or_create(name="Admin")
    sync_role_permissions()
    user.groups.add(group)
    return user


@pytest.fixture
def superuser(db):
    """A superuser with an admin password (for rules that must stop everyone)."""
    from apps.accounts.models import User

    return User.objects.create_superuser("0711000003", password="a-long-staff-password-1")

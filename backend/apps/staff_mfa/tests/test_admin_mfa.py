"""Staff two-step sign-in on the Django admin (Phase 6 WS-1, D-081, KI-007)."""

import threading
import time

import pytest
from django.contrib import admin
from django.db import connections
from django_otp.oath import totp
from django_otp.plugins.otp_totp.models import TOTPDevice

from apps.accounts.models import User
from apps.core.admin_site import (
    ADMIN_LOGIN_SESSION_KEY,
    ADMIN_PENDING_SESSION_KEY,
    ADMIN_SESSION_SECONDS,
    PENDING_MAX_AGE_SECONDS,
)
from apps.staff_mfa.models import RecoveryCode, RecoveryCodeDevice
from apps.staff_mfa.services import verify_code
from apps.staff_mfa.tests.helpers import (
    STAFF_TEST_PASSWORD,
    admin_url,
    current_code,
    enrol,
    sign_in,
)

pytestmark = pytest.mark.django_db

LOGIN = admin_url("login/")
VERIFY = admin_url("login/verify/")
USERS = admin_url("accounts/user/")


@pytest.fixture
def no_device_pause(settings):
    """django-otp also pauses a device for 1, 2, 4 … seconds after each wrong
    code. Tests of our own counters switch that pause off."""
    settings.OTP_TOTP_THROTTLE_FACTOR = 0
    settings.STAFF_MFA_RECOVERY_THROTTLE_FACTOR = 0


@pytest.fixture
def staff():
    return User.objects.create_superuser("0712345678", password=STAFF_TEST_PASSWORD)


def _password(client, user, **extra):
    return client.post(LOGIN, {"username": user.phone, "password": STAFF_TEST_PASSWORD}, **extra)


def _shift_admin_clock(monkeypatch, seconds: int) -> None:
    """Move only the admin sign-in clock forward (not allauth's rate limits)."""
    from types import SimpleNamespace

    from apps.core import admin_site

    real = time.time
    monkeypatch.setattr(admin_site, "time", SimpleNamespace(time=lambda: real() + seconds))


def _code_at(device, steps_from_now: int) -> str:
    """The code the app showed (or will show) ``steps_from_now`` periods away."""
    drift = device.drift + steps_from_now
    return f"{totp(device.bin_key, device.step, device.t0, device.digits, drift):06d}"


# --- the password step does not sign anyone in (review M-1) ---------------------


def test_password_alone_does_not_sign_in_or_open_admin(client, staff):
    enrol(staff)
    response = _password(client, staff)
    assert response.status_code == 302
    assert response["Location"].startswith(VERIFY)
    assert "_auth_user_id" not in client.session  # no signed-in session anywhere
    assert ADMIN_LOGIN_SESSION_KEY not in client.session
    assert client.get(USERS).status_code == 302
    assert client.get("/api/v1/basket").status_code in (200, 401, 403)  # not as staff
    assert "_auth_user_id" not in client.session


def test_correct_code_signs_in_with_an_eight_hour_session(client, staff):
    sign_in(client, staff)
    assert client.get(USERS).status_code == 200
    assert client.session[ADMIN_LOGIN_SESSION_KEY] is True
    assert ADMIN_PENDING_SESSION_KEY not in client.session
    assert client.session.get_expiry_age() == ADMIN_SESSION_SECONDS


def test_wrong_code_is_refused(client, staff):
    enrol(staff)
    _password(client, staff)
    response = client.post(VERIFY, {"code": "000000"})
    assert response.status_code == 200
    assert b"not correct" in response.content
    assert "_auth_user_id" not in client.session
    assert client.get(USERS).status_code == 302


def test_a_code_cannot_be_used_twice(client, staff):
    device = enrol(staff)
    code = current_code(device)
    _password(client, staff)
    assert client.post(VERIFY, {"code": code}).status_code == 302
    client.logout()
    _password(client, staff)
    response = client.post(VERIFY, {"code": code})  # same code again (replay)
    assert response.status_code == 200
    assert "_auth_user_id" not in client.session


def test_an_old_code_is_refused(client, staff):
    device = enrol(staff)
    _password(client, staff)
    response = client.post(VERIFY, {"code": _code_at(device, -3)})  # 90 s old
    assert response.status_code == 200
    assert "_auth_user_id" not in client.session


def test_unconfirmed_authenticators_are_ignored(client, staff):
    device = TOTPDevice.objects.create(user=staff, name="half set up", confirmed=False)
    response = _password(client, staff)
    assert response.status_code == 200  # refused like a wrong password, no code step
    assert b"Please enter the correct" in response.content
    assert ADMIN_PENDING_SESSION_KEY not in client.session
    assert verify_code(staff, current_code(device)) is None


def test_staff_without_an_authenticator_cannot_get_in(client, staff, caplog):
    """The answer is the same as for a wrong password, so a guesser cannot tell
    that the password was right (implementation review finding 3); the real
    reason goes to the server log."""
    response = _password(client, staff)
    assert response.status_code == 200
    assert b"Please enter the correct" in response.content
    assert b"not set up" not in response.content
    assert "two-step sign-in not set up" in caplog.text
    assert client.post(VERIFY, {"code": "123456"}).status_code == 302  # back to login
    assert "_auth_user_id" not in client.session


def test_the_code_page_needs_a_correct_password_first(client, staff):
    enrol(staff)
    response = client.post(VERIFY, {"code": current_code(enrol(staff))})
    assert response.status_code == 302
    assert response["Location"] == LOGIN
    assert "_auth_user_id" not in client.session


def test_a_waiting_password_expires_after_five_minutes(client, staff, monkeypatch):
    device = enrol(staff)
    _password(client, staff)
    _shift_admin_clock(monkeypatch, PENDING_MAX_AGE_SECONDS + 1)
    response = client.post(VERIFY, {"code": current_code(device)})
    assert response.status_code == 302 and response["Location"] == LOGIN
    assert "_auth_user_id" not in client.session


def test_admin_access_ends_eight_hours_after_the_code_however_active(client, staff, monkeypatch):
    """Implementation review M-3: the session's own expiry moves forward on each
    save, so a hard limit is checked from the time of the code step."""
    sign_in(client, staff)
    assert client.get(USERS).status_code == 200
    _shift_admin_clock(monkeypatch, ADMIN_SESSION_SECONDS + 1)
    assert client.get(USERS).status_code == 302
    assert "_auth_user_id" not in client.session  # session cleared


def test_a_wrong_password_is_checked_once(client, staff):
    """Implementation review finding 2: Django's own login view is not run on a
    failed attempt, so the password is hashed once and nobody is signed in."""
    from django.contrib.auth.signals import user_login_failed

    calls = []

    def count(**kwargs):
        calls.append(1)

    user_login_failed.connect(count)
    try:
        response = client.post(LOGIN, {"username": staff.phone, "password": "wrong-password-000"})
    finally:
        user_login_failed.disconnect(count)
    assert response.status_code == 200
    assert b"Please enter the correct" in response.content
    assert len(calls) == 1
    assert "_auth_user_id" not in client.session


def test_a_session_from_another_sign_in_is_not_enough(client, staff):
    """Review L-2: replaces the old start-up switch. Staff + admin flag without a
    verified second step is refused."""
    client.force_login(staff)
    session = client.session
    session[ADMIN_LOGIN_SESSION_KEY] = True
    session.save()
    assert client.get(USERS).status_code == 302


def test_next_is_kept_but_other_sites_are_refused(client, staff):
    device = enrol(staff)
    response = client.post(
        f"{LOGIN}?next={USERS}", {"username": staff.phone, "password": STAFF_TEST_PASSWORD}
    )
    response = client.post(response["Location"], {"code": current_code(device)})
    assert response["Location"] == USERS
    client.logout()
    response = client.post(
        LOGIN,
        {"username": staff.phone, "password": STAFF_TEST_PASSWORD, "next": "https://evil.example/"},
    )
    assert "evil" not in response["Location"]
    response = client.post(f"{VERIFY}?next=https://evil.example/", {"code": current_code(device)})
    assert response["Location"] == admin_url()


# --- recovery codes ---------------------------------------------------------------


def _recovery(user) -> list[str]:
    device = RecoveryCodeDevice.objects.create(user=user, name="Recovery codes", confirmed=True)
    return device.generate_codes()


def test_a_recovery_code_works_once(client, staff, no_device_pause):
    enrol(staff)
    codes = _recovery(staff)
    _password(client, staff)
    assert client.post(VERIFY, {"code": codes[0].lower().replace("-", " ")}).status_code == 302
    assert client.get(USERS).status_code == 200
    client.logout()
    _password(client, staff)
    assert client.post(VERIFY, {"code": codes[0]}).status_code == 200  # used
    assert client.post(VERIFY, {"code": codes[1]}).status_code == 302  # another one works


def test_recovery_codes_are_stored_only_as_hashes(staff):
    codes = _recovery(staff)
    stored = list(RecoveryCode.objects.values_list("code_hash", flat=True))
    assert len(stored) == 10 and len(set(codes)) == 10
    for code in codes:
        assert code.replace("-", "") not in "".join(stored)
    assert all(len(h) == 64 for h in stored)


def test_new_recovery_codes_replace_the_old_ones(staff):
    device = RecoveryCodeDevice.objects.create(user=staff, name="r", confirmed=True)
    old = device.generate_codes()
    device.generate_codes()
    assert verify_code(staff, old[0]) is None


# --- attempt limits (review M-4) ----------------------------------------------------


def test_five_wrong_codes_block_the_account_even_with_the_right_one(client, staff):
    device = enrol(staff)
    _recovery(staff)
    _password(client, staff)
    # Mixing authenticator and recovery guesses shares one counter.
    guesses = ["000000", "AAAA-AAAA-AAAA-AAAA", "111111", "BBBB-BBBB-BBBB-BBBB", "222222"]
    assert [client.post(VERIFY, {"code": g}).status_code for g in guesses] == [200] * 5
    assert client.post(VERIFY, {"code": current_code(device)}).status_code == 429
    assert "_auth_user_id" not in client.session


def test_one_address_cannot_guess_codes_for_many_accounts(client):
    users = []
    for i in range(11):
        user = User.objects.create_superuser(f"07120000{i:02d}", password=STAFF_TEST_PASSWORD)
        enrol(user)
        users.append(user)
    statuses = []
    for user in users:
        _password(client, user, REMOTE_ADDR="203.0.113.9")
        statuses.append(
            client.post(VERIFY, {"code": "000000"}, REMOTE_ADDR="203.0.113.9").status_code
        )
    assert statuses == [200] * 10 + [429]


def test_a_successful_code_clears_the_account_counter(client, staff, no_device_pause):
    device = enrol(staff)
    _password(client, staff)
    for _ in range(4):
        client.post(VERIFY, {"code": "000000"})
    assert client.post(VERIFY, {"code": current_code(device)}).status_code == 302
    client.logout()
    _password(client, staff, REMOTE_ADDR="198.51.100.7")
    statuses = [
        client.post(VERIFY, {"code": "000000"}, REMOTE_ADDR="198.51.100.7").status_code
        for _ in range(6)
    ]
    assert statuses == [200] * 5 + [429]


def test_a_device_pauses_after_a_wrong_code(client, staff):
    """django-otp's own throttle (kept on in production): after a wrong code the
    authenticator refuses further codes for a growing pause. Checked on the
    device, not by timing requests, so a slow test run cannot make it flaky."""
    device = enrol(staff)
    _password(client, staff)
    client.post(VERIFY, {"code": "000000"})
    device.refresh_from_db()
    assert device.throttling_failure_count == 1
    allowed, _ = device.verify_is_allowed()
    assert allowed is False


# --- admin pages (review H-1) -------------------------------------------------------


def test_no_admin_page_can_show_or_add_authenticators():
    assert not admin.site.is_registered(TOTPDevice)
    assert not admin.site.is_registered(RecoveryCodeDevice)
    assert not admin.site.is_registered(RecoveryCode)


def test_customer_cannot_use_the_admin_steps(client):
    customer = User.objects.create_user("0712000777")
    customer.set_password(STAFF_TEST_PASSWORD)
    customer.save()
    response = _password(client, customer)
    assert response.status_code == 200  # Django's "staff account" error
    assert ADMIN_PENDING_SESSION_KEY not in client.session


# --- same code sent twice at once (review M-2) ---------------------------------------


def _race(fn, n=2):
    barrier = threading.Barrier(n, timeout=10)
    results = []

    def run():
        try:
            barrier.wait()
            results.append(fn())
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run) for _ in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


@pytest.mark.django_db(transaction=True)
def test_the_same_authenticator_code_sent_twice_at_once_works_once():
    user = User.objects.create_superuser("0712345678", password=STAFF_TEST_PASSWORD)
    code = current_code(enrol(user))
    results = _race(lambda: verify_code(user, code) is not None)
    assert sorted(results) == [False, True]


@pytest.mark.django_db(transaction=True)
def test_the_same_recovery_code_sent_twice_at_once_works_once():
    user = User.objects.create_superuser("0712345678", password=STAFF_TEST_PASSWORD)
    code = _recovery(user)[0]
    results = _race(lambda: verify_code(user, code) is not None)
    assert sorted(results) == [False, True]

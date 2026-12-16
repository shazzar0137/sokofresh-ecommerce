"""Staff two-step sign-in for Django admin (D-031, D-081, Phase 6 WS-1).

Password on the admin login page, then a six-digit code emailed to the staff
member, or one of their one-time recovery codes.
"""

import hashlib
import re
import smtplib
from datetime import timedelta
from io import StringIO

import pytest
from django.conf import settings
from django.core import mail
from django.core.management import CommandError, call_command
from django.test import Client
from django.utils import timezone
from django_otp.plugins.otp_email.models import EmailDevice

from apps.accounts import mfa
from apps.accounts.models import RecoveryCode, RecoveryCodeDevice, User
from apps.core.admin_site import ADMIN_LOGIN_SESSION_KEY

pytestmark = pytest.mark.django_db

ADMIN = "/" + settings.ADMIN_URL
LOGIN = f"{ADMIN}login/"
PASSWORD = "a-long-staff-password-1"  # noqa: S105 - test value
PAGE = f"{ADMIN}accounts/user/"


@pytest.fixture
def boss():
    user = User.objects.create_superuser("0712345678", password=PASSWORD)
    return user


@pytest.fixture
def codes(boss):
    """The boss is set up: codes go to boss@example.com; returns their recovery codes."""
    return mfa.enrol(boss, "boss@example.com", actor="test")


def _password(client, phone="0712345678", password=PASSWORD, **extra):
    return client.post(LOGIN, {"username": phone, "password": password}, **extra)


def _code(client, token, device=None, phone="0712345678", **extra):
    data = {"username": phone, "password": PASSWORD, "otp_token": token}
    if device is not None:
        data["otp_device"] = device.persistent_id
    return client.post(LOGIN, data, **extra)


def _emailed_code() -> str:
    return re.search(r"\b(\d{6})\b", mail.outbox[-1].body).group(1)


def _allow_new_email(user):
    EmailDevice.objects.filter(user=user).update(last_generated_timestamp=None)


# --- The normal sign-in --------------------------------------------------------


def test_a_correct_password_emails_a_code_but_does_not_open_admin(client, codes):
    response = _password(client)
    assert response.status_code == 200
    assert "We have emailed you a 6-digit code" in response.content.decode()
    assert len(mail.outbox) == 1
    message = mail.outbox[0]
    assert message.to == ["boss@example.com"]
    assert message.subject == "Your SokoFresh staff sign-in code"
    assert "works once, for 5 minutes" in message.body
    # Password alone: not signed in, and no admin page opens.
    assert "_auth_user_id" not in client.session
    assert client.get(PAGE).status_code == 302


def test_the_emailed_code_completes_the_sign_in_for_12_hours(client, codes):
    _password(client)
    response = _code(client, _emailed_code())
    assert response.status_code == 302
    assert client.get(PAGE).status_code == 200
    assert client.session[ADMIN_LOGIN_SESSION_KEY] is True
    assert client.session.get_expiry_age() == 12 * 60 * 60


def test_a_wrong_code_is_refused(client, codes):
    _password(client)
    code = _emailed_code()
    wrong = f"{(int(code) + 1) % 1_000_000:06d}"
    response = _code(client, wrong)
    assert response.status_code == 200
    assert "That code is not right, or it has expired" in response.content.decode()
    assert client.get(PAGE).status_code == 302


def test_an_expired_code_is_refused(client, codes, boss):
    _password(client)
    code = _emailed_code()
    EmailDevice.objects.filter(user=boss).update(valid_until=timezone.now() - timedelta(seconds=1))
    assert _code(client, code).status_code == 200
    assert client.get(PAGE).status_code == 302


def test_a_used_code_cannot_be_used_again(client, codes):
    _password(client)
    code = _emailed_code()
    assert _code(client, code).status_code == 302
    client.logout()
    other = Client()
    assert _code(other, code).status_code == 200
    assert other.get(PAGE).status_code == 302


def test_another_users_device_cannot_be_chosen(client, codes, boss):
    """django-otp refuses a device that belongs to someone else; the code is then
    checked against the signed-in user's own email code."""
    intruder = User.objects.create_user("0712000001", password=PASSWORD, is_staff=True)
    mfa.enrol(intruder, "intruder@example.com", actor="test")
    intruder_device = EmailDevice.objects.get(user=intruder)
    intruder_device.generate_token(valid_secs=300)
    response = _code(client, intruder_device.token, device=intruder_device)
    assert response.status_code == 200
    assert client.get(PAGE).status_code == 302


def test_new_code_waits_a_minute(client, codes):
    _password(client)
    response = _password(client)
    assert "less than a minute ago" in response.content.decode()
    assert len(mail.outbox) == 1


def test_wrong_codes_slow_down_further_tries(client, codes, boss):
    _password(client)
    code = _emailed_code()
    _code(client, f"{(int(code) + 1) % 1_000_000:06d}")
    # Straight after a wrong code, even the right one is held back for a moment.
    response = _code(client, code)
    assert response.status_code == 200
    assert "temporarily disabled" in response.content.decode()
    EmailDevice.objects.filter(user=boss).update(
        throttling_failure_timestamp=timezone.now() - timedelta(seconds=5)
    )
    assert _code(client, code).status_code == 302


def test_code_guesses_share_the_five_attempts_per_account(client, codes):
    """H-2: a correct password never resets the attempt counter; only a complete
    sign-in does. So someone with the password still gets 5 POSTs per 15 minutes."""
    _password(client)
    code = _emailed_code()
    for guess in ("000001", "000002", "000003", "000004"):
        _code(client, guess)
    response = _code(client, code)
    assert response.status_code == 429
    assert client.get(PAGE).status_code == 302


def test_a_mail_failure_shows_a_plain_message_without_server_details(client, codes, monkeypatch):
    def broken(self, body, **kwargs):
        raise smtplib.SMTPException("relay smtp.internal.example refused auth for user x")

    monkeypatch.setattr(EmailDevice, "send_mail", broken)
    response = _password(client)
    page = response.content.decode()
    assert "We could not send the code just now" in page
    assert "smtp.internal.example" not in page
    assert client.get(PAGE).status_code == 302


def test_after_a_mail_failure_a_new_code_can_be_sent_straight_away(client, codes, monkeypatch):
    original = EmailDevice.send_mail

    def broken(self, body, **kwargs):
        raise smtplib.SMTPException("temporary failure")

    monkeypatch.setattr(EmailDevice, "send_mail", broken)
    _password(client)
    monkeypatch.setattr(EmailDevice, "send_mail", original)
    response = _password(client)
    assert "We have emailed you a 6-digit code" in response.content.decode()
    assert len(mail.outbox) == 1
    assert _code(client, _emailed_code()).status_code == 302


def test_the_code_is_not_logged(client, codes, caplog):
    caplog.set_level("DEBUG")
    _password(client)
    code = _emailed_code()
    _code(client, code)
    assert code not in caplog.text


def test_the_login_page_labels_and_has_no_inline_script(client, codes):
    page = _password(client).content.decode()
    assert 'name="otp_token"' in page
    assert "Send a new code" in page
    assert "<script>" not in page and "<style>" not in page


# --- Accounts without two-step sign-in, and other ways in ----------------------


def test_staff_without_two_step_sign_in_cannot_enter(client, boss):
    response = _password(client)
    assert response.status_code == 200
    assert "Two-step sign-in is not set up for this account" in response.content.decode()
    assert mail.outbox == []
    assert "_auth_user_id" not in client.session


def test_a_customer_with_a_password_gets_no_code(client):
    User.objects.create_user("0711000010", password=PASSWORD)
    response = _password(client, phone="0711000010")
    assert response.status_code == 200
    assert mail.outbox == []


def test_a_session_with_the_admin_flag_but_no_second_step_is_refused(client, codes, boss):
    """H-1: the admin flag alone is not enough; the session must be verified."""
    client.force_login(boss)
    session = client.session
    session[ADMIN_LOGIN_SESSION_KEY] = True
    session.save()
    assert client.get(PAGE).status_code == 302


def test_a_reset_signs_the_user_out_of_admin_everywhere(admin_login, staff_user):
    client = admin_login(staff_user)
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 200
    mfa.reset(staff_user, actor="test")
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 302
    # And they cannot sign in again until set up again.
    other = Client()
    response = _password(other, phone=staff_user.phone)
    assert "not set up" in response.content.decode()


def test_the_staff_session_ends_12_hours_after_sign_in_even_if_used(admin_login, staff_user):
    """SEC-005: saving the session again does not extend the 12 hours."""
    import time

    from apps.core.admin_site import ADMIN_SIGNED_IN_AT_SESSION_KEY

    client = admin_login(staff_user)
    session = client.session
    session[ADMIN_SIGNED_IN_AT_SESSION_KEY] = int(time.time()) - 12 * 60 * 60 - 5
    session.save()
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 302


def test_a_session_without_a_sign_in_time_is_refused(admin_login, staff_user):
    from apps.core.admin_site import ADMIN_SIGNED_IN_AT_SESSION_KEY

    client = admin_login(staff_user)
    session = client.session
    del session[ADMIN_SIGNED_IN_AT_SESSION_KEY]
    session.save()
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 302


def test_django_otp_device_pages_are_not_in_admin(admin_login, superuser):
    """SEC-003: second-step devices are managed only with staff_mfa."""
    from django.contrib import admin

    assert not admin.site.is_registered(EmailDevice)
    assert not admin.site.is_registered(RecoveryCodeDevice)
    client = admin_login(superuser)
    assert client.get(f"{ADMIN}otp_email/emaildevice/").status_code == 404


def test_removing_staff_status_closes_admin(admin_login, staff_user):
    client = admin_login(staff_user)
    User.objects.filter(pk=staff_user.pk).update(is_staff=False)
    assert client.get(f"{ADMIN}catalogue/product/").status_code == 302


# --- Recovery codes ------------------------------------------------------------


def test_a_recovery_code_works_once(client, codes, boss):
    device = RecoveryCodeDevice.objects.get(user=boss)
    _password(client)
    assert _code(client, codes[0], device=device).status_code == 302
    assert client.get(PAGE).status_code == 200
    client.logout()
    other = Client()
    assert _code(other, codes[0], device=device).status_code == 200
    assert other.get(PAGE).status_code == 302
    assert device.codes.count() == 9


def test_new_recovery_codes_end_sessions_signed_in_with_an_old_one(client, codes, boss):
    """SEC-002: after a leak the owner runs new-codes; that must end the session."""
    device = RecoveryCodeDevice.objects.get(user=boss)
    assert _code(client, codes[0], device=device).status_code == 302
    assert client.get(PAGE).status_code == 200
    mfa.new_recovery_codes(boss)
    assert client.get(PAGE).status_code == 302


def test_the_recovery_code_wait_is_capped(codes, boss):
    """SEC-004: many wrong recovery codes give at most about 8.5 minutes' wait."""
    device = RecoveryCodeDevice.objects.get(user=boss)
    for _ in range(30):
        device.throttle_increment()
    device.refresh_from_db()
    assert device.throttling_failure_count == 10
    device.throttling_failure_timestamp = timezone.now() - timedelta(seconds=2**9 + 1)
    assert device.verify_is_allowed()[0] is True


def test_recovery_codes_accept_lower_case_and_spaces(client, codes, boss):
    device = RecoveryCodeDevice.objects.get(user=boss)
    typed = codes[1].lower().replace("-", " ")
    assert _code(client, typed, device=device).status_code == 302


def test_recovery_codes_are_stored_only_as_digests(codes, boss):
    stored = set(RecoveryCode.objects.filter(device__user=boss).values_list("digest", flat=True))
    assert len(stored) == 10
    for code in codes:
        assert code not in stored
        assert code.replace("-", "") not in stored
        assert hashlib.sha256(code.replace("-", "").encode()).hexdigest() in stored
    assert all(len(code.replace("-", "")) == 17 for code in codes)


def test_new_recovery_codes_replace_the_old_ones(client, codes, boss):
    new = mfa.new_recovery_codes(boss)
    device = RecoveryCodeDevice.objects.get(user=boss)
    assert _code(client, codes[2], device=device).status_code == 200
    # Pass the short pause that follows a wrong code.
    RecoveryCodeDevice.objects.filter(pk=device.pk).update(
        throttling_failure_timestamp=timezone.now() - timedelta(seconds=5)
    )
    assert _code(Client(), new[0], device=device).status_code == 302


def test_a_recovery_code_for_a_device_that_is_not_yours_is_refused(client, codes, boss):
    other = User.objects.create_user("0712000002", password=PASSWORD, is_staff=True)
    other_codes = mfa.enrol(other, "other@example.com", actor="test")
    other_device = RecoveryCodeDevice.objects.get(user=other)
    assert _code(client, other_codes[0], device=other_device).status_code == 200
    assert client.get(PAGE).status_code == 302


@pytest.mark.parametrize("junk", ["", "123456", "x" * 40, "ACDEF-GHJKM-NPQRT-U0"])
def test_malformed_recovery_codes_are_refused(client, codes, boss, junk):
    device = RecoveryCodeDevice.objects.get(user=boss)
    assert _code(client, junk, device=device).status_code == 200


# --- The staff_mfa command ------------------------------------------------------


def _run(*args):
    out = StringIO()
    call_command("staff_mfa", *args, stdout=out)
    return out.getvalue()


def test_enrol_prints_ten_codes_once_and_logs_masked(boss, caplog):
    staff = User.objects.create_user("0712000003", password=PASSWORD, is_staff=True)
    caplog.set_level("INFO")
    output = _run(
        "enrol", "--phone", "0712000003", "--email", "Staff@Example.com", "--by", "0712345678"
    )
    printed = re.findall(r"^  ([A-Z0-9-]{20})$", output, re.MULTILINE)
    assert len(printed) == 10
    assert EmailDevice.objects.get(user=staff).email == "staff@example.com"
    assert "+254712000003" not in output and "+254712000003" not in caplog.text
    assert "staff_mfa enrolled" in caplog.text
    assert printed[0] not in caplog.text


def test_only_a_superuser_can_be_named_as_responsible(boss):
    User.objects.create_user("0712000003", password=PASSWORD, is_staff=True)
    with pytest.raises(CommandError, match="active superuser"):
        _run("enrol", "--phone", "0712345678", "--email", "a@example.com", "--by", "0712000003")


def test_customers_cannot_be_enrolled(boss):
    User.objects.create_user("0712000004")
    with pytest.raises(CommandError, match="only for active staff"):
        _run("enrol", "--phone", "0712000004", "--email", "a@example.com", "--by", "0712345678")


def test_enrol_needs_a_valid_email(boss):
    with pytest.raises(CommandError, match="valid email"):
        _run("enrol", "--phone", "0712345678", "--email", "not-an-email", "--by", "0712345678")


def test_new_codes_needs_an_enrolled_account(boss):
    with pytest.raises(CommandError, match="use 'enrol' first"):
        _run("new-codes", "--phone", "0712345678", "--by", "0712345678")


def test_reset_and_status(codes, boss):
    staff = User.objects.create_user("0712000005", password=PASSWORD, is_staff=True)
    status = _run("status")
    assert "+2547*****678: set up" in status
    assert "+2547*****005: NOT SET UP" in status
    assert "+254712345678" not in status
    _run("reset", "--phone", "0712345678", "--by", "0712345678")
    assert not EmailDevice.objects.filter(user=boss).exists()
    assert not RecoveryCodeDevice.objects.filter(user=boss).exists()
    assert staff.pk  # unaffected


def test_unknown_phone_is_a_clear_error(boss):
    with pytest.raises(CommandError, match="No account"):
        _run("reset", "--phone", "0799999999", "--by", "0712345678")


# --- One code, two requests at the same moment ---------------------------------


@pytest.mark.django_db(transaction=True)
def test_one_emailed_code_cannot_be_used_by_two_requests_at_once(monkeypatch):
    """The first request checks the code while holding the device row; the second
    must wait for it and then find the code already used. Without the row lock the
    second request would check the same unused code and also sign in."""
    import threading

    from django.db import connections

    user = User.objects.create_superuser("0712345678", password=PASSWORD)
    mfa.enrol(user, "boss@example.com", actor="test")
    device = EmailDevice.objects.get(user=user)
    device.generate_token(valid_secs=300)
    code = device.token

    inside = threading.Event()
    release = threading.Event()
    entered = []
    original = EmailDevice.verify_token

    def slow_verify(self, token):
        entered.append(threading.current_thread().name)
        if len(entered) == 1:
            inside.set()
            release.wait(5)
        return original(self, token)

    monkeypatch.setattr(EmailDevice, "verify_token", slow_verify)
    results = {}

    def attempt(name):
        try:
            results[name] = _code(Client(enforce_csrf_checks=False), code).status_code
        finally:
            connections.close_all()

    first = threading.Thread(target=attempt, args=("first",), name="first")
    first.start()
    assert inside.wait(5)
    second = threading.Thread(target=attempt, args=("second",), name="second")
    second.start()
    second.join(1.0)
    # The second request is still waiting for the lock, not checking the code.
    assert entered == ["first"]
    release.set()
    first.join(10)
    second.join(10)
    assert sorted(results.values()) == [200, 302]

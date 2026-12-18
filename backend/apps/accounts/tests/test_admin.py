"""Django admin works with the custom user model (ADR-0008)."""

import pytest
from django.conf import settings

from apps.accounts.models import User
from conftest import staff_sign_in

pytestmark = pytest.mark.django_db

ADMIN = "/" + settings.ADMIN_URL


@pytest.fixture
def admin_client(client):
    """Signed in the way staff really sign in: the admin login page with a password
    and the emailed code."""
    user = User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    assert staff_sign_in(client, user).status_code == 302
    return client


def test_user_list_and_add_pages_load(admin_client):
    assert admin_client.get(f"{ADMIN}accounts/user/").status_code == 200
    assert admin_client.get(f"{ADMIN}accounts/user/add/").status_code == 200


def test_staff_can_add_a_customer_without_a_password(admin_client):
    response = admin_client.post(
        f"{ADMIN}accounts/user/add/",
        {"phone": "0722 000 001", "usable_password": "false"},
    )
    assert response.status_code == 302, response.content[:500]
    user = User.objects.get(phone="+254722000001")
    assert not user.has_usable_password()


def test_customers_cannot_open_admin(client):
    customer = User.objects.create_user("0712345679")
    client.force_login(customer)
    response = client.get(f"{ADMIN}accounts/user/")
    assert response.status_code == 302  # redirected to the admin login


@pytest.mark.parametrize("phone", ["12345", "+447911123456", "0202222222"])
def test_invalid_phone_shows_a_form_error_not_a_crash(admin_client, phone):
    """DB-1: previously HTTP 500."""
    response = admin_client.post(
        f"{ADMIN}accounts/user/add/", {"phone": phone, "usable_password": "false"}
    )
    assert response.status_code == 200
    assert response.context["adminform"].form.errors["phone"]
    assert not User.objects.filter(phone__contains=phone[-5:]).exclude(is_superuser=True).exists()


def test_admin_404_pages_stay_html(admin_client):
    """ARCH-8: JSON error pages are only for API paths."""
    response = admin_client.get(f"{ADMIN}no-such-page/")
    assert response.status_code == 404
    assert response["Content-Type"].startswith("text/html")


def test_admin_needs_a_password_sign_in_on_the_admin_page(client):
    """RSEC-1: a session from any other sign-in (e.g. SMS code) does not open admin."""
    staff = User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    client.force_login(staff)  # like a code or API sign-in
    assert client.get(f"{ADMIN}accounts/user/").status_code == 302


def test_customer_promoted_to_staff_keeps_no_admin_access(client):
    """RSEC-1: promotion does not upgrade an existing SMS-code session."""
    import re

    from apps.notifications import sms

    customer = User.objects.create_user("0712345678")
    base = "/_allauth/browser/v1"
    client.post(
        f"{base}/auth/code/request", {"phone": "+254712345678"}, content_type="application/json"
    )
    code = re.search(r"\b(\d{6})\b", sms.outbox[-1].body).group(1)
    assert (
        client.post(
            f"{base}/auth/code/confirm", {"code": code}, content_type="application/json"
        ).status_code
        == 200
    )
    customer.is_staff = customer.is_superuser = True
    customer.save()
    assert client.get(f"{ADMIN}accounts/user/").status_code == 302


def test_headless_password_login_is_not_available(client):
    """RSEC-1 / BSEC-2: allauth's API password login is shadowed (404), so staff
    passwords can only be tried on the admin login page, which limits attempts."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    response = client.post(
        "/_allauth/browser/v1/auth/login",
        {"phone": "+254712345678", "password": "a-long-staff-password-1"},
        content_type="application/json",
    )
    assert response.status_code == 404
    assert "_auth_user_id" not in client.session
    assert client.get(f"{ADMIN}accounts/user/").status_code == 302


def _admin_login(client, phone="0712345678", password="wrong-password-0000", **extra):  # noqa: S107 - test value
    """One POST of the password form (a wrong password by default)."""
    return client.post(f"{ADMIN}login/", {"username": phone, "password": password}, **extra)


def _sign_in(client, phone="+254712345678", **extra):
    """A complete staff sign-in (two POSTs: password, then the emailed code)."""
    return staff_sign_in(client, User.objects.get(phone=phone), **extra)


def test_admin_login_blocks_a_phone_after_five_failed_passwords(client):
    """BSEC-1: 40 wrong passwords used to be followed by a successful login."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    statuses = [_admin_login(client).status_code for _ in range(5)]
    assert statuses == [200] * 5  # the form, with "please enter a correct ..." errors
    # Even the right password is refused while the phone number is blocked.
    response = _admin_login(client, password="a-long-staff-password-1")
    assert response.status_code == 429
    assert "_auth_user_id" not in client.session


def test_admin_login_blocks_an_ip_guessing_across_many_phones(client):
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    statuses = [_admin_login(client, phone=f"07120000{i:02d}").status_code for i in range(11)]
    assert statuses == [200] * 10 + [429]
    # A different address is not affected by that IP's block.
    assert _sign_in(client, REMOTE_ADDR="198.51.100.7").status_code == 302


def test_admin_login_still_works_after_a_few_typos(client):
    """A full sign-in takes two POSTs (password, code), so three typos still leave room."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(3):
        assert _admin_login(client).status_code == 200
    response = _sign_in(client)
    assert response.status_code == 302
    assert client.session["sokofresh_admin_password_login"] is True


@pytest.mark.parametrize(
    "spelling",
    ["+254712345678", "254712345678", "0712 345 678", "0712-345-678", " 0712345678 "],
)
def test_other_spellings_of_a_blocked_number_are_blocked_too(client, spelling):
    """RR-1: the limit is per account, not per typed text (the login normalises it)."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(5):
        _admin_login(client, phone="0712345678", REMOTE_ADDR="203.0.113.1")
    response = _admin_login(
        client, phone=spelling, password="a-long-staff-password-1", REMOTE_ADDR="203.0.113.2"
    )
    assert response.status_code == 429


def test_rotating_spellings_and_addresses_cannot_add_guesses(client):
    """RR-1: 5 guesses per account, however the number is written, from any IP."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    spellings = ["0712345678", "+254712345678", "254712345678", "0712 345 678", "0712.345.678"]
    statuses = [
        _admin_login(client, phone=spelling, REMOTE_ADDR=f"203.0.113.{i}").status_code
        for i, spelling in enumerate(spellings * 2)
    ]
    assert statuses == [200] * 5 + [429] * 5


def test_the_attempt_is_recorded_before_the_password_is_checked(client, monkeypatch):
    """RR-2: recording first (under allauth's cache lock) closes the burst race in
    which parallel guesses all passed a check made before any was recorded."""
    from allauth.core import ratelimit
    from django.contrib.admin import AdminSite

    from apps.core.admin_site import ADMIN_LOGIN_ACCOUNT_ACTION

    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(4):
        _admin_login(client)
    seen = {}
    original = AdminSite.login

    def spy(self, request, extra_context=None):
        seen["room_left"] = ratelimit.consume(
            request, action=ADMIN_LOGIN_ACCOUNT_ACTION, key="+254712345678", dry_run=True
        )
        return original(self, request, extra_context)

    monkeypatch.setattr(AdminSite, "login", spy)
    _admin_login(client)
    assert seen == {"room_left": False}  # the 5th attempt was counted before the check


def test_a_successful_login_clears_earlier_typos(client):
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(3):
        _admin_login(client)
    assert _sign_in(client).status_code == 302
    client.logout()
    assert [_admin_login(client).status_code for _ in range(6)] == [200] * 5 + [429]


def test_a_successful_login_does_not_reset_the_ip_counter(client):
    """RR-11: one valid password must not buy an address unlimited guesses."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for i in range(8):
        assert _admin_login(client, phone=f"07120000{i:02d}").status_code == 200
    assert _sign_in(client).status_code == 302  # POSTs 9 and 10 from this address
    client.logout()
    assert _admin_login(client, phone="0712000099").status_code == 429


def test_refusals_for_one_account_do_not_use_up_the_ip_allowance(client):
    """RR-12: a blocked account's extra attempts do not count against the address."""
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(5):
        _admin_login(client)
    for _ in range(10):
        assert _admin_login(client).status_code == 429
    assert _admin_login(client, phone="0712000001").status_code == 200


def test_successful_admin_logins_are_not_counted_against_the_account(client):
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(4):  # 8 POSTs: more than the 5 allowed per account, under the IP limit
        assert _sign_in(client).status_code == 302
        client.logout()


def test_admin_login_page_still_loads_when_blocked(client):
    User.objects.create_superuser("0712345678", password="a-long-staff-password-1")
    for _ in range(5):
        _admin_login(client)
    assert client.get(f"{ADMIN}login/").status_code == 200


def test_signing_in_elsewhere_removes_the_admin_flag(admin_client):
    from apps.core.admin_site import ADMIN_LOGIN_SESSION_KEY

    assert admin_client.session[ADMIN_LOGIN_SESSION_KEY] is True
    admin_client.force_login(User.objects.get(phone="+254712345678"))
    assert ADMIN_LOGIN_SESSION_KEY not in admin_client.session

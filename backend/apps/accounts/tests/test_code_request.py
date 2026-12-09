"""The wrapped code-request endpoint (Phase 5: B-2, B-8 to B-10, proposal S-1).

Order of checks: per-IP limit, Turnstile, per-number limits, SMS budget,
account creation, then allauth. Cloudflare is stubbed with respx; SMS goes to
the in-memory outbox. No real network call is made.
"""

import logging
import threading
from datetime import timedelta
from urllib.parse import parse_qs

import httpx
import pytest
import respx
from django.core.management import call_command
from django.db import connection
from django.test import Client
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.tests.factories import UserFactory
from apps.notifications import sms

pytestmark = pytest.mark.django_db

URL = "/_allauth/browser/v1/auth/code/request"
SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
NEW = "+254799000001"


def request_code(client=None, phone=NEW, token="tok", **headers):  # noqa: S107 - a placeholder Turnstile token
    client = client or Client()
    if token is not None:
        headers["X-Turnstile-Token"] = token
    return client.post(URL, {"phone": phone}, content_type="application/json", headers=headers)


def code_of(response):
    return response.json()["errors"][0]["code"]


# --- Turnstile ----------------------------------------------------------------------


@pytest.mark.real_turnstile
@respx.mock
def test_valid_turnstile_token_is_checked_with_cloudflare(settings):
    settings.TURNSTILE_SECRET_KEY = "0x-fake-secret-not-real"  # noqa: S105
    route = respx.post(SITEVERIFY).mock(return_value=httpx.Response(200, json={"success": True}))
    response = request_code(token="good-token")
    assert response.status_code == 401  # allauth's pending code flow
    sent = parse_qs(route.calls.last.request.content.decode())
    assert sent["secret"] == ["0x-fake-secret-not-real"]
    assert sent["response"] == ["good-token"]
    assert sent["remoteip"] == ["127.0.0.1"]
    assert len(sms.outbox) == 1


@pytest.mark.real_turnstile
@pytest.mark.parametrize(
    "cloudflare",
    [
        httpx.Response(200, json={"success": False, "error-codes": ["invalid-input-response"]}),
        httpx.Response(200, json={"success": False, "error-codes": ["timeout-or-duplicate"]}),
        httpx.Response(200, json={"success": "true"}),  # not the boolean true
        httpx.Response(200, text="not json"),
        httpx.Response(500, json={"success": True}),
        httpx.ReadTimeout("slow"),
        httpx.ConnectError("down"),
    ],
)
@respx.mock
def test_turnstile_failure_refuses_and_creates_nothing(cloudflare, caplog):
    route = respx.post(SITEVERIFY)
    if isinstance(cloudflare, Exception):
        route.mock(side_effect=cloudflare)
    else:
        route.mock(return_value=cloudflare)
    with caplog.at_level(logging.DEBUG):
        response = request_code(token="bad-token")
    assert response.status_code == 400
    assert code_of(response) == "turnstile_failed"
    assert not User.objects.exists()
    assert sms.outbox == []
    assert NEW not in caplog.text and "bad-token" not in caplog.text


@pytest.mark.real_turnstile
@pytest.mark.parametrize("token", [None, "", "x" * 2049])
@respx.mock(assert_all_called=False)
def test_missing_or_oversized_token_is_refused_without_calling_cloudflare(token, respx_mock):
    route = respx_mock.post(SITEVERIFY)
    response = request_code(token=token)
    assert response.status_code == 400
    assert code_of(response) == "turnstile_failed"
    assert not route.called


@pytest.mark.real_turnstile
@respx.mock
def test_failed_turnstile_does_not_use_up_the_number_limit():
    route = respx.post(SITEVERIFY).mock(return_value=httpx.Response(200, json={"success": False}))
    for _ in range(5):
        assert request_code(token="bad").status_code == 400
    route.mock(return_value=httpx.Response(200, json={"success": True}))
    assert request_code(token="good").status_code == 401


# --- Limits -------------------------------------------------------------------------


def test_per_number_limit_is_exact():
    statuses = [request_code().status_code for _ in range(4)]
    assert statuses == [401, 401, 401, 429]
    assert len(sms.outbox) == 3


def test_per_number_limit_applies_to_local_and_international_formats(settings):
    """The limit is keyed on the normalised number, so formats can't bypass it."""
    for _ in range(3):
        request_code(phone=NEW)
    # Local format is rejected by allauth (400), but it is counted first.
    assert request_code(phone="0799000001").status_code == 429


def test_daily_number_limit(settings):
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "phone_short": "100/min"}
    statuses = [request_code().status_code for _ in range(11)]
    assert statuses.count(429) == 1 and statuses[-1] == 429


def test_per_ip_limit(settings):
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "ip": "4/min"}
    statuses = [request_code(phone=f"+2547990000{i:02d}").status_code for i in range(5)]
    assert statuses == [401, 401, 401, 401, 429]
    response = request_code(phone="+254799000099")
    assert code_of(response) == "too_many_requests"
    assert 0 < int(response["Retry-After"]) <= 60


def test_spoofed_forwarded_for_does_not_bypass_the_ip_limit(settings):
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "ip": "2/min"}
    statuses = [
        request_code(phone=f"+2547990000{i:02d}", **{"X-Forwarded-For": f"9.9.9.{i}"}).status_code
        for i in range(3)
    ]
    assert statuses == [401, 401, 429]


@pytest.mark.django_db(transaction=True)
def test_parallel_requests_never_exceed_the_number_limit():
    results = []
    barrier = threading.Barrier(10)

    def worker():
        try:
            barrier.wait()
            results.append(request_code().status_code)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker) for _ in range(10)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(results).count(429) == 7
    assert len(sms.outbox) == 3
    assert User.objects.filter(phone=NEW).count() == 1


# --- Budget -------------------------------------------------------------------------


def test_exhausted_budget_answers_503_before_creating_an_account(settings):
    settings.SMS_DAILY_BUDGET = 1
    assert request_code(phone="+254799000002").status_code == 401
    response = request_code()
    assert response.status_code == 503
    assert code_of(response) == "sms_unavailable"
    assert not User.objects.filter(phone=NEW).exists()
    assert len(sms.outbox) == 1


# --- Accounts, CSRF, privacy --------------------------------------------------------


def test_staff_number_gets_the_customer_answer_and_no_sms():
    UserFactory(phone=NEW, is_staff=True)
    customer = request_code(phone="+254799000002")
    staff = request_code()
    assert staff.status_code == customer.status_code == 401
    assert staff.json() == customer.json()
    assert [m.to for m in sms.outbox] == ["+254799000002"]
    assert User.objects.get(phone=NEW).pending_first_sign_in is False


def test_csrf_is_enforced():
    client = Client(enforce_csrf_checks=True)
    response = request_code(client)
    assert response.status_code == 403
    assert not User.objects.exists()
    assert sms.outbox == []


def test_only_post_is_allowed():
    assert Client().get(URL).status_code == 405


@pytest.mark.parametrize("body", [b"not json", b"[]", b'{"phone": 712345678}', b"{}"])
def test_malformed_bodies_create_nothing(body):
    response = Client().post(
        URL, body, content_type="application/json", headers={"X-Turnstile-Token": "t"}
    )
    assert response.status_code == 400
    assert not User.objects.exists()
    assert sms.outbox == []


def test_logs_never_hold_the_code_or_the_full_number(caplog):
    with caplog.at_level(logging.DEBUG):
        request_code()
    code = sms.outbox[-1].body.split()[4].rstrip(".")
    assert code.isdigit()
    assert code not in caplog.text
    assert NEW not in caplog.text


# --- Purge of never-confirmed accounts ----------------------------------------------


def test_purge_deletes_only_old_pending_customer_accounts(settings):
    old = timezone.now() - timedelta(hours=25)
    stale = UserFactory(phone="+254799000011", pending_first_sign_in=True, date_joined=old)
    fresh = UserFactory(phone="+254799000012", pending_first_sign_in=True)
    confirmed = UserFactory(phone="+254799000013", date_joined=old)
    staff = UserFactory(
        phone="+254799000014", pending_first_sign_in=True, date_joined=old, is_staff=True
    )
    call_command("purge_unverified_accounts")
    remaining = set(User.objects.values_list("pk", flat=True))
    assert stale.pk not in remaining
    assert {fresh.pk, confirmed.pk, staff.pk} <= remaining


@pytest.mark.real_turnstile
@pytest.mark.parametrize(
    ("secret", "passes"),
    [
        ("1x0000000000000000000000000000000AA", True),
        ("2x0000000000000000000000000000000AA", False),
        ("3x0000000000000000000000000000000AA", False),
    ],
)
@respx.mock(assert_all_called=False)
def test_cloudflare_test_keys_are_answered_without_a_network_call(
    settings, respx_mock, secret, passes
):
    settings.TURNSTILE_SECRET_KEY = secret
    route = respx_mock.post(SITEVERIFY)
    response = request_code(token="XXXX.DUMMY.TOKEN.XXXX")
    assert (response.status_code == 401) is passes
    assert not route.called


# --- Phase 5 security review fixes -------------------------------------------------------


@pytest.mark.parametrize("kind", ["staff", "inactive", "customer", "unknown"])
def test_without_an_sms_provider_every_number_gets_503(settings, kind):
    """SEC-P5-2: staff and deactivated numbers cannot be told apart by status code."""
    settings.SMS_BACKEND = "apps.notifications.sms.DisabledSmsBackend"
    if kind == "staff":
        UserFactory(phone=NEW, is_staff=True)
    elif kind == "inactive":
        UserFactory(phone=NEW, is_active=False)
    elif kind == "customer":
        UserFactory(phone=NEW)
    response = request_code()
    assert response.status_code == 503 and code_of(response) == "sms_unavailable"
    if kind == "unknown":
        assert not User.objects.exists()


@pytest.mark.real_turnstile
@respx.mock(assert_all_called=False)
def test_requests_without_turnstile_do_not_use_up_the_ip_limit(settings, respx_mock):
    """SEC-P5-5: only requests that passed Turnstile count towards the 30/min IP limit."""
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "ip": "2/min"}
    for _ in range(5):
        assert request_code(token=None).status_code == 400
    respx_mock.post(SITEVERIFY).mock(return_value=httpx.Response(200, json={"success": True}))
    assert request_code(phone="+254799000002").status_code == 401


def test_pre_turnstile_cap(settings):
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "ip_pre": "2/min"}
    statuses = [request_code(phone=f"+2547990000{i:02d}").status_code for i in range(3)]
    assert statuses == [401, 401, 429]


def test_a_new_code_restarts_the_pending_account_clock():
    """SEC-P5-8: the purge never removes an account whose owner is signing in."""
    request_code()
    old = timezone.now() - timedelta(hours=23, minutes=59)
    User.objects.filter(phone=NEW).update(date_joined=old)
    request_code()
    call_command("purge_unverified_accounts")
    assert User.objects.filter(phone=NEW).exists()


@pytest.mark.real_turnstile
@respx.mock
def test_turnstile_answer_that_is_not_an_object_is_refused():
    respx.post(SITEVERIFY).mock(return_value=httpx.Response(200, json=["success"]))
    assert code_of(request_code(token="t")) == "turnstile_failed"


def test_inactive_number_gets_the_customer_answer_and_no_sms():
    UserFactory(phone=NEW, is_active=False)
    customer = request_code(phone="+254799000002")
    inactive = request_code()
    assert inactive.status_code == customer.status_code == 401
    assert inactive.json() == customer.json()
    assert [m.to for m in sms.outbox] == ["+254799000002"]


@pytest.mark.real_turnstile
@pytest.mark.parametrize("body", [[], "x", {"success": False, "error-codes": 5}])
@respx.mock
def test_odd_cloudflare_json_is_refused_not_a_500(body):
    respx.post(SITEVERIFY).mock(return_value=httpx.Response(200, json=body))
    assert code_of(request_code(token="t")) == "turnstile_failed"


@pytest.mark.parametrize("kind", ["staff", "inactive", "customer"])
def test_during_a_provider_outage_every_number_gets_503(settings, kind):
    """RR-1: after one failed send, all numbers answer 503 for a while."""
    settings.SMS_BACKEND = "apps.notifications.sms.AfricasTalkingSmsBackend"
    settings.AFRICASTALKING_USERNAME = "sandbox"
    settings.AFRICASTALKING_API_KEY = "fake-test-key-not-real"  # noqa: S105
    with respx.mock:
        respx.post("https://api.sandbox.africastalking.com/version1/messaging").mock(
            return_value=httpx.Response(500)
        )
        first = request_code(phone="+254799000002")  # a customer's send fails
    assert code_of(first) == "sms_unavailable"
    if kind == "staff":
        UserFactory(phone=NEW, is_staff=True)
    elif kind == "inactive":
        UserFactory(phone=NEW, is_active=False)
    else:
        UserFactory(phone=NEW)
    with respx.mock(assert_all_called=False) as mock:
        response = request_code()
        assert not mock.calls
    assert response.status_code == 503 and response.json() == first.json()


def test_one_refused_number_does_not_block_other_numbers(settings):
    """NEW-1: Africa's Talking refusing one number (e.g. 406 blacklisted)."""
    settings.SMS_BACKEND = "apps.notifications.sms.AfricasTalkingSmsBackend"
    settings.AFRICASTALKING_USERNAME = "sandbox"
    settings.AFRICASTALKING_API_KEY = "fake-test-key-not-real"  # noqa: S105

    def answer(request):
        refused = "%2B254799000099" in request.content.decode()
        code = 406 if refused else 101
        return httpx.Response(201, json={"SMSMessageData": {"Recipients": [{"statusCode": code}]}})

    with respx.mock:
        respx.post("https://api.sandbox.africastalking.com/version1/messaging").mock(
            side_effect=answer
        )
        refused = request_code(phone="+254799000099")
        other = request_code(phone="+254799000002")
    assert code_of(refused) == "sms_unavailable"
    assert other.status_code == 401


def test_budget_used_up_during_the_request_answers_alike_afterwards(settings, monkeypatch):
    """L-1: a budget race sets the same short outage answer for every number."""
    from apps.notifications import sms as sms_module

    settings.SMS_DAILY_BUDGET = 1
    monkeypatch.setattr(sms_module, "budget_remaining", lambda: 1)
    monkeypatch.setattr("apps.accounts.views.budget_remaining", lambda: 1)
    assert request_code(phone="+254799000002").status_code == 401  # uses the budget
    raced = request_code(phone="+254799000003")  # pre-check passes, spend refused
    assert code_of(raced) == "sms_unavailable"
    UserFactory(phone=NEW, is_staff=True)
    assert request_code().json() == raced.json()


def test_with_account_creation_off_unknown_numbers_get_no_account_and_no_sms(settings):
    """Production default until S-1 is approved (ARCH-8 check): no 500, the same
    pending answer as a customer, no SMS, no account."""
    settings.ACCOUNT_SIGNUP_OPEN = False
    UserFactory(phone="+254799000002")
    known = request_code(phone="+254799000002")
    unknown = request_code()
    assert unknown.status_code == known.status_code == 401
    assert unknown.json() == known.json()
    assert [m.to for m in sms.outbox] == ["+254799000002"]
    assert not User.objects.filter(phone=NEW).exists()


def test_one_address_gets_at_most_its_daily_share(settings):
    """ADV-2: one address cannot use up the whole SMS budget."""
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "ip_day": "3/day"}
    statuses = [request_code(phone=f"+2547990000{i:02d}").status_code for i in range(4)]
    assert statuses == [401, 401, 401, 429]


def test_local_format_creates_no_pending_account_but_counts():
    """allauth refuses "07..." (400); no pending account is left behind."""
    response = request_code(phone="0799000001")
    assert response.status_code == 400
    assert not User.objects.exists()


@pytest.mark.parametrize("code", [401, 502])
def test_risk_hold_and_gateway_rejection_are_per_number(settings, code):
    """ADV-1 residual: 401 RiskHold / 502 RejectedByGateway do not stop everyone."""
    settings.SMS_BACKEND = "apps.notifications.sms.AfricasTalkingSmsBackend"
    settings.AFRICASTALKING_USERNAME = "sandbox"
    settings.AFRICASTALKING_API_KEY = "fake-test-key-not-real"  # noqa: S105

    def answer(request):
        status = code if "%2B254799000099" in request.content.decode() else 101
        return httpx.Response(
            201, json={"SMSMessageData": {"Recipients": [{"statusCode": status}]}}
        )

    with respx.mock:
        respx.post("https://api.sandbox.africastalking.com/version1/messaging").mock(
            side_effect=answer
        )
        assert code_of(request_code(phone="+254799000099")) == "sms_unavailable"
        assert request_code(phone="+254799000002").status_code == 401


@pytest.mark.parametrize("route", ["request", "confirm", "resend"])
def test_reauthentication_by_code_is_not_available(route):
    """ADV-6: no SMS path without Turnstile and our limits."""
    client = Client()
    client.force_login(UserFactory(phone="+254799000002"))
    response = client.post(
        f"/_allauth/browser/v1/auth/reauthenticate/code/{route}",
        {"phone": "+254799000002"},
        content_type="application/json",
    )
    assert response.status_code == 404
    assert sms.outbox == []


def test_surrounding_spaces_still_get_an_account_and_a_code():
    """ADV-13: allauth accepts " +2547... " after stripping; so must the wrapper."""
    response = request_code(phone=f" {NEW} ")
    assert response.status_code == 401
    assert User.objects.filter(phone=NEW, pending_first_sign_in=True).exists()
    assert [m.to for m in sms.outbox] == [NEW]

"""The owner's sandbox check command (B-3). Africa's Talking is stubbed with respx."""

from io import StringIO

import httpx
import pytest
import respx
from django.core.management import CommandError, call_command

pytestmark = pytest.mark.django_db

FAKE_KEY = "fake-test-key-not-real"  # noqa: S105 - placeholder, not a credential
SANDBOX_URL = "https://api.sandbox.africastalking.com/version1/messaging"
OK = httpx.Response(
    201, json={"SMSMessageData": {"Recipients": [{"statusCode": 101, "status": "Success"}]}}
)


@pytest.fixture
def at(settings):
    settings.SMS_BACKEND = "apps.notifications.sms.AfricasTalkingSmsBackend"
    settings.AFRICASTALKING_USERNAME = "sandbox"
    settings.AFRICASTALKING_API_KEY = FAKE_KEY
    settings.AFRICASTALKING_SANDBOX = True
    return settings


@respx.mock
def test_sandbox_send_prints_only_safe_details(at):
    route = respx.post(SANDBOX_URL).mock(return_value=OK)
    out = StringIO()
    call_command("send_test_sms", "0712345678", stdout=out)
    text = out.getvalue()
    assert route.call_count == 1
    assert "SANDBOX" in text and "+2547*****678" in text and "Accepted" in text
    assert FAKE_KEY not in text and "+254712345678" not in text
    assert "code" not in route.calls.last.request.content.decode().lower()


def test_refuses_other_backends(settings):
    settings.SMS_BACKEND = "apps.notifications.sms.LocMemSmsBackend"
    with pytest.raises(CommandError, match="nothing sent"):
        call_command("send_test_sms", "0712345678")


def test_refuses_missing_credentials(at):
    at.AFRICASTALKING_API_KEY = ""
    with pytest.raises(CommandError, match="Set AFRICASTALKING_USERNAME"):
        call_command("send_test_sms", "0712345678")


def test_refuses_live_mode_without_the_flag(at):
    at.AFRICASTALKING_SANDBOX = False
    with respx.mock(assert_all_called=False) as mock:
        with pytest.raises(CommandError, match="--live"):
            call_command("send_test_sms", "0712345678")
        assert not mock.calls


def test_refuses_invalid_numbers(at):
    with pytest.raises(CommandError):
        call_command("send_test_sms", "+14155550100")


@respx.mock
def test_provider_failure_is_reported_safely(at):
    respx.post(SANDBOX_URL).mock(return_value=httpx.Response(401, text="bad key"))
    with pytest.raises(CommandError, match="refused the credentials") as excinfo:
        call_command("send_test_sms", "0712345678")
    assert FAKE_KEY not in str(excinfo.value)

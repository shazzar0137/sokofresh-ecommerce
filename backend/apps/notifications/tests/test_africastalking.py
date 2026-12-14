"""Africa's Talking SMS backend (B-3). Every call is stubbed with respx: no real SMS.

The API key used here is a made-up placeholder, never a real key.
"""

import logging
from urllib.parse import parse_qs

import httpx
import pytest
import respx

from apps.notifications import sms

pytestmark = pytest.mark.django_db

FAKE_KEY = "fake-test-key-not-real"  # noqa: S105 - placeholder, not a credential
SANDBOX_URL = "https://api.sandbox.africastalking.com/version1/messaging"
LIVE_URL = "https://api.africastalking.com/version1/messaging"


def accepted(status_code=101):
    return httpx.Response(
        201,
        json={
            "SMSMessageData": {
                "Message": "Sent to 1/1 Total Cost: KES 0.8000",
                "Recipients": [
                    {
                        "statusCode": status_code,
                        "number": "+254712345678",
                        "cost": "KES 0.8000",
                        "status": "Success",
                        "messageId": "ATXid_test",
                    }
                ],
            }
        },
    )


@pytest.fixture
def at(settings):
    settings.SMS_BACKEND = "apps.notifications.sms.AfricasTalkingSmsBackend"
    settings.AFRICASTALKING_USERNAME = "sandbox"
    settings.AFRICASTALKING_API_KEY = FAKE_KEY
    settings.AFRICASTALKING_SANDBOX = True
    settings.AFRICASTALKING_SENDER_ID = ""
    return settings


@respx.mock
def test_sandbox_request_shape(at):
    route = respx.post(SANDBOX_URL).mock(return_value=accepted())
    sms.send_sms("0712345678", "Your SokoFresh code is 123456.")
    assert route.call_count == 1
    request = route.calls.last.request
    assert request.headers["apiKey"] == FAKE_KEY
    assert request.headers["Accept"] == "application/json"
    form = parse_qs(request.content.decode())
    assert form == {
        "username": ["sandbox"],
        "to": ["+254712345678"],
        "message": ["Your SokoFresh code is 123456."],
    }


@respx.mock
def test_live_endpoint_and_sender_id(at):
    at.AFRICASTALKING_SANDBOX = False
    at.AFRICASTALKING_USERNAME = "sokofresh"
    at.AFRICASTALKING_SENDER_ID = "SOKOFRESH"
    route = respx.post(LIVE_URL).mock(return_value=accepted())
    sms.send_sms("0712345678", "hello")
    assert parse_qs(route.calls.last.request.content.decode())["from"] == ["SOKOFRESH"]


@respx.mock
def test_sender_id_is_not_sent_in_the_sandbox(at):
    at.AFRICASTALKING_SENDER_ID = "SOKOFRESH"
    route = respx.post(SANDBOX_URL).mock(return_value=accepted())
    sms.send_sms("0712345678", "hello")
    assert "from" not in parse_qs(route.calls.last.request.content.decode())


@pytest.mark.parametrize("code", [100, 101, 102])
@respx.mock
def test_accepted_status_codes(at, code):
    respx.post(SANDBOX_URL).mock(return_value=accepted(code))
    sms.send_sms("0712345678", "hello")


@pytest.mark.parametrize(
    ("response", "message"),
    [
        (accepted(405), r"did not accept the message \(405\)"),  # insufficient balance
        (accepted(500), r"did not accept the message \(500\)"),  # provider error
        (httpx.Response(401, text="The supplied authentication is invalid"), "credentials"),
        (httpx.Response(500, text="oops"), "HTTP 500"),
        (httpx.Response(201, text="not json"), "unexpected answer"),
        (httpx.Response(201, json={"SMSMessageData": {"Recipients": []}}), "unexpected answer"),
        (httpx.Response(201, json={"unexpected": True}), "unexpected answer"),
    ],
)
@respx.mock
def test_failures_raise_a_safe_error(at, caplog, response, message):
    respx.post(SANDBOX_URL).mock(return_value=response)
    with caplog.at_level(logging.DEBUG), pytest.raises(sms.SmsProviderError, match=message):
        sms.send_sms("0712345678", "Your SokoFresh code is 123456.")
    _assert_no_secrets(caplog.text)


@respx.mock
def test_timeout_is_not_retried(at, caplog):
    """The message may already be on its way: a retry could send it twice."""
    route = respx.post(SANDBOX_URL).mock(side_effect=httpx.ReadTimeout("slow"))
    with pytest.raises(sms.SmsProviderError, match="in time"):
        sms.send_sms("0712345678", "Your SokoFresh code is 123456.")
    assert route.call_count == 1
    _assert_no_secrets(caplog.text)


@respx.mock
def test_connection_failure_is_retried_once(at):
    """Nothing was sent if the connection could not be opened, so one retry is safe."""
    route = respx.post(SANDBOX_URL).mock(side_effect=[httpx.ConnectError("refused"), accepted()])
    sms.send_sms("0712345678", "hello")
    assert route.call_count == 2


@respx.mock
def test_connection_failure_twice_gives_up(at):
    route = respx.post(SANDBOX_URL).mock(side_effect=httpx.ConnectError("refused"))
    with pytest.raises(sms.SmsProviderError, match="could not be reached"):
        sms.send_sms("0712345678", "hello")
    assert route.call_count == 2


@pytest.mark.parametrize("missing", ["AFRICASTALKING_USERNAME", "AFRICASTALKING_API_KEY"])
def test_missing_configuration_refuses_to_send(at, missing):
    setattr(at, missing, "")
    with respx.mock(assert_all_called=False) as mock:
        with pytest.raises(sms.SmsNotConfigured):
            sms.send_sms("0712345678", "hello")
        assert not mock.calls


def test_host_outside_the_allow_list_is_refused(at):
    at.OUTBOUND_HTTP_ALLOWED_HOSTS = []
    with respx.mock(assert_all_called=False) as mock:
        with pytest.raises(sms.SmsProviderError):
            sms.send_sms("0712345678", "hello")
        assert not mock.calls


@respx.mock
def test_success_log_masks_the_number_and_hides_the_message(at, caplog):
    respx.post(SANDBOX_URL).mock(return_value=accepted())
    with caplog.at_level(logging.DEBUG):
        sms.send_sms("0712345678", "Your SokoFresh code is 123456.")
    assert "+2547*****678" in caplog.text
    _assert_no_secrets(caplog.text)


def _assert_no_secrets(text: str) -> None:
    assert "123456" not in text
    assert "+254712345678" not in text
    assert "0712345678" not in text
    assert FAKE_KEY not in text


@pytest.mark.parametrize("code", [403, 404, 406, 407, 409])
@respx.mock
def test_a_refused_number_is_not_an_outage(at, code):
    """NEW-1: one blacklisted/invalid number must not stop codes for everyone."""
    respx.post(SANDBOX_URL).mock(return_value=accepted(code))
    with pytest.raises(sms.SmsRecipientRejected):
        sms.send_sms("0712345678", "hello")
    assert sms.sms_outage() is False


@respx.mock
def test_a_service_failure_is_an_outage(at):
    respx.post(SANDBOX_URL).mock(return_value=httpx.Response(500))
    with pytest.raises(sms.SmsProviderError):
        sms.send_sms("0712345678", "hello")
    assert sms.sms_outage() is True

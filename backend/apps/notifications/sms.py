"""Sending SMS messages.

The backend is chosen with settings.SMS_BACKEND (like Django's EMAIL_BACKEND):

- ConsoleSmsBackend : development. Prints the message with the number masked.
- LocMemSmsBackend  : tests. Keeps messages in `outbox` so tests can read codes.
- DisabledSmsBackend: refuses to send, so nothing silently pretends to work.
- AfricasTalkingSmsBackend: Africa's Talking SMS API over httpx (ADR-0011 item
  11; no SDK), sandbox or live by configuration (Phase 5).

Every message, whatever the backend, first passes the **daily SMS budget**
(``SMS_DAILY_BUDGET`` messages per calendar day, Africa/Nairobi time; atomic
PostgreSQL counter): when it is used up, ``SmsBudgetExhausted`` is raised and
a warning is logged for staff (KI-012, B-9).

Production refuses the console and in-memory backends (config/settings/prod.py).
Logs never contain the message text (it may hold a sign-in code) or a full
phone number.
"""

import logging
import os
import stat
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import httpx
from django.conf import settings
from django.utils import timezone
from django.utils.module_loading import import_string

from apps.core.http import OutboundHostNotAllowed, outbound_client
from apps.core.phone import mask_phone, normalize_kenyan_mobile

logger = logging.getLogger("apps.notifications.sms")


class SmsError(RuntimeError):
    """An SMS could not be sent. The message is safe to log (no code, no number)."""


class SmsNotConfigured(SmsError):
    """Raised when no real SMS backend is configured."""


class SmsBudgetExhausted(SmsError):
    """The daily SMS budget is used up."""


class SmsProviderError(SmsError):
    """The provider failed or could not be reached (the whole service)."""


class SmsRecipientRejected(SmsError):
    """The provider refused this one number (invalid, blacklisted, DND...).

    Not an outage: other numbers still get codes (re-review NEW-1).
    """


@dataclass(frozen=True)
class SmsMessage:
    to: str
    body: str


class BaseSmsBackend:
    # True for backends that never deliver real messages (refused in production).
    dev_only = False
    # True for a backend that refuses every message (no provider configured).
    never_sends = False

    def send(self, message: SmsMessage) -> None:  # pragma: no cover - interface
        raise NotImplementedError


class ConsoleSmsBackend(BaseSmsBackend):
    """Development only: shows the message so a developer can sign in locally."""

    dev_only = True

    def send(self, message: SmsMessage) -> None:
        print(f"[SMS to {mask_phone(message.to)}] {message.body}", flush=True)  # noqa: T201


# Messages sent with LocMemSmsBackend (tests clear it between tests).
outbox: list[SmsMessage] = []


class LocMemSmsBackend(BaseSmsBackend):
    dev_only = True

    def send(self, message: SmsMessage) -> None:
        outbox.append(message)


class CiFileSmsBackend(BaseSmsBackend):
    """**Real-stack CI only** (Stage A BE-1, FB-6): appends each message to the
    file ``SMS_CI_OUTBOX_FILE`` so the CI job can read the sign-in code and sign
    in under production settings. Nothing is delivered and nothing is printed:
    the file lives in the job's temporary folder and is never uploaded.

    Production refuses it (``dev_only``) unless ``DJANGO_ALLOW_CI_SIMULATED_SMS``
    is set on a CI runner with Cloudflare's test keys and no Africa's Talking
    credentials (config/settings/prod.py).
    """

    dev_only = True
    ci_only = True

    def send(self, message: SmsMessage) -> None:
        path = Path(settings.SMS_CI_OUTBOX_FILE)
        if not settings.SMS_CI_OUTBOX_FILE or not path.is_absolute():
            raise SmsNotConfigured("SMS_CI_OUTBOX_FILE must be an absolute path.")
        # Owner-only folder (0700) and file (0600); no symlinks followed, and a
        # file or folder someone else made is refused (re-review SA-4).
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        folder = path.parent.lstat()
        if folder.st_uid != os.getuid() or stat.S_IMODE(folder.st_mode) & 0o077:
            raise SmsNotConfigured("SMS_CI_OUTBOX_FILE's folder must be private to this user.")
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
        info = os.fstat(fd)
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
            os.close(fd)
            raise SmsNotConfigured("SMS_CI_OUTBOX_FILE must be a private (0600) file.")
        with os.fdopen(fd, "a", encoding="utf-8") as handle:
            handle.write(f"{mask_phone(message.to)} {message.body}\n")


class DisabledSmsBackend(BaseSmsBackend):
    never_sends = True

    def send(self, message: SmsMessage) -> None:
        raise SmsNotConfigured("No SMS backend is configured (set SMS_BACKEND).")


# Africa's Talking recipient status codes that mean "accepted" (100 Processed,
# 101 Sent, 102 Queued). Anything else is a failure for that recipient.
_AT_ACCEPTED = {100, 101, 102}
# Refusals about this recipient only: 401 RiskHold, 502 RejectedByGateway
# (carrier-specific; adversarial ADV-1), 403 InvalidPhoneNumber, 404
# UnsupportedNumberType, 406 UserInBlacklist, 407 CouldNotRoute, 409
# DoNotDisturbRejection. Other codes (402 InvalidSenderId, 405
# InsufficientBalance, 500, 501) concern the whole service.
_AT_RECIPIENT_REFUSALS = {401, 403, 404, 406, 407, 409, 502}
AT_LIVE_BASE = "https://api.africastalking.com"
AT_SANDBOX_BASE = "https://api.sandbox.africastalking.com"
AT_PATH = "/version1/messaging"


class AfricasTalkingSmsBackend(BaseSmsBackend):
    """Africa's Talking SMS API (legacy messaging endpoint, works in sandbox and live).

    Settings: ``AFRICASTALKING_USERNAME`` ("sandbox" in the sandbox),
    ``AFRICASTALKING_API_KEY``, ``AFRICASTALKING_SANDBOX`` (bool),
    ``AFRICASTALKING_SENDER_ID`` (optional, live only).

    Retries: one retry only when the connection could not be opened (nothing
    was sent). A timeout or error after the request was sent is **not** retried:
    the message may already be on its way, and a retry could send it twice.
    """

    def __init__(self) -> None:
        self.username = settings.AFRICASTALKING_USERNAME
        self.api_key = settings.AFRICASTALKING_API_KEY
        self.sandbox = settings.AFRICASTALKING_SANDBOX
        self.sender_id = settings.AFRICASTALKING_SENDER_ID
        if not self.username or not self.api_key:
            raise SmsNotConfigured("Africa's Talking username and API key are required.")
        self.base_url = AT_SANDBOX_BASE if self.sandbox else AT_LIVE_BASE

    def _post(self, client: httpx.Client, data: dict) -> httpx.Response:
        for attempt in (1, 2):
            try:
                return client.post(AT_PATH, data=data)
            except httpx.ConnectError:
                if attempt == 2:
                    raise
        raise AssertionError("unreachable")  # pragma: no cover

    def send(self, message: SmsMessage) -> None:
        data = {"username": self.username, "to": message.to, "message": message.body}
        if self.sender_id and not self.sandbox:
            data["from"] = self.sender_id
        headers = {"apiKey": self.api_key, "Accept": "application/json"}
        try:
            with outbound_client(
                self.base_url, timeout=settings.AFRICASTALKING_TIMEOUT_SECONDS, headers=headers
            ) as client:
                response = self._post(client, data)
        except httpx.TimeoutException as exc:
            raise SmsProviderError("Africa's Talking did not answer in time.") from exc
        except (httpx.HTTPError, OutboundHostNotAllowed) as exc:
            raise SmsProviderError("Africa's Talking could not be reached.") from exc
        if response.status_code in (401, 403):
            raise SmsProviderError("Africa's Talking refused the credentials.")
        if response.status_code >= 400:
            raise SmsProviderError(f"Africa's Talking answered HTTP {response.status_code}.")
        try:
            recipients = response.json()["SMSMessageData"]["Recipients"]
            status_code = int(recipients[0]["statusCode"])
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise SmsProviderError("Africa's Talking sent an unexpected answer.") from exc
        if status_code in _AT_RECIPIENT_REFUSALS:
            raise SmsRecipientRejected(f"Africa's Talking refused this number ({status_code}).")
        if status_code not in _AT_ACCEPTED:
            raise SmsProviderError(f"Africa's Talking did not accept the message ({status_code}).")


def get_backend() -> BaseSmsBackend:
    return import_string(settings.SMS_BACKEND)()


_OUTAGE_KEY = "sms_provider_outage"
OUTAGE_SECONDS = 120


def sms_outage() -> bool:
    """True for a short time after the provider failed to send a message.

    The code-request view then answers 503 for every number before allauth runs,
    so numbers that never get an SMS (staff, deactivated) cannot be told apart
    from customers during an outage (re-review RR-1).
    """
    from django.core.cache import cache

    return bool(cache.get(_OUTAGE_KEY))


def _record_outage() -> None:
    from django.core.cache import cache

    cache.set(_OUTAGE_KEY, True, OUTAGE_SECONDS)


def sms_configured() -> bool:
    """False when the configured backend can never send (DisabledSmsBackend)."""
    return not import_string(settings.SMS_BACKEND).never_sends


# --- Daily budget --------------------------------------------------------------------

_BUDGET_KEY = "sms_budget"


def _today_window() -> tuple[str, datetime]:
    """Key and start (midnight, Africa/Nairobi) of today's budget window."""
    local_now = timezone.localtime(timezone.now())
    start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    return f"{_BUDGET_KEY}:{start.date().isoformat()}", start


# apps.core.ratelimit imports models, so it is imported when used: prod.py
# imports this module (SMS_BACKEND check) before the app registry is ready.


def budget_remaining() -> int:
    from apps.core.ratelimit import current_count

    key, start = _today_window()
    return max(settings.SMS_DAILY_BUDGET - current_count(key, start), 0)


def _spend_budget() -> None:
    from apps.core.ratelimit import hit

    key, start = _today_window()
    result = hit(key, settings.SMS_DAILY_BUDGET, 86_400, window_start=start)
    if result.allowed and result.count == max(1, settings.SMS_DAILY_BUDGET * 8 // 10):
        logger.warning(
            "80%% of the daily SMS budget (%s) used; check for abuse", settings.SMS_DAILY_BUDGET
        )
    if not result.allowed:
        if result.count == settings.SMS_DAILY_BUDGET + 1:
            # Once per day, at the first refusal: visible to staff in the logs.
            logger.warning(
                "Daily SMS budget of %s used up; SMS refused until midnight (Nairobi time)",
                settings.SMS_DAILY_BUDGET,
            )
        raise SmsBudgetExhausted("The daily SMS budget is used up.")


def send_sms(to: str, body: str) -> None:
    """Send one SMS. `to` is normalised to E.164 first; invalid numbers raise.

    Raises SmsBudgetExhausted, SmsNotConfigured, SmsProviderError or
    SmsRecipientRejected (all SmsError) when the message cannot be sent. A
    refused or failed send still counts against the budget (it may have cost
    money).
    """
    message = SmsMessage(to=normalize_kenyan_mobile(to), body=body)
    try:
        _spend_budget()
        get_backend().send(message)
    except SmsError as exc:
        logger.error("SMS to %s not sent: %s", mask_phone(message.to), exc)
        if isinstance(exc, (SmsProviderError, SmsBudgetExhausted)):
            # Whole-service failures only (not one refused number, NEW-1); a
            # budget used up mid-request too, so every number answers alike (L-1).
            _record_outage()
        raise
    logger.info("SMS sent to %s", mask_phone(message.to))

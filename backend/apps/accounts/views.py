"""POST /_allauth/browser/v1/auth/code/request, wrapped (Phase 5, B-2 and B-8 to B-10).

allauth headless does the sign-in itself (code, expiry, attempts, session). This
view runs first and adds what allauth does not have, in this order:

1. high per-IP cap before Turnstile (``ip_pre``) -> 429 ``too_many_requests``
2. Cloudflare Turnstile (``X-Turnstile-Token``)  -> 400 ``turnstile_failed``
3. atomic per-IP limit (``ip``), counted only after Turnstile passed, so
   token-less floods from a shared carrier IP cannot lock others out -> 429
4. atomic per-number limits                 -> 429 ``too_many_requests``
5. an SMS provider is configured, did not fail in the last 2 minutes, and
   the daily SMS budget is not used up
                                            -> 503 ``sms_unavailable`` (for every
   number, so staff and deactivated numbers, which never get an SMS, cannot be
   told apart by status code: review SEC-P5-2)
6. first sign-in creates the account (S-1): an unknown valid Kenyan number gets
   an unverified customer account, so allauth sends a code exactly as it does
   for an existing account (known and unknown numbers take the same path: no
   account enumeration).

Then allauth's own view runs (its validation and limits stay in force). If the
SMS could not be sent, the answer becomes 503 ``sms_unavailable``; that reveals
nothing because every valid customer number gets a code.

Errors use allauth's response format, like the rest of the /_allauth/ API.
CSRF: Django's middleware checks this view (it is not exempt).
"""

import json
import logging

from allauth.headless.account.views import RequestLoginCodeView
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_http_methods
from rest_framework.throttling import BaseThrottle

from apps.core.phone import InvalidPhoneNumber, mask_phone, normalize_kenyan_mobile
from apps.core.ratelimit import hit, parse_rate
from apps.notifications.services import budget_remaining, sms_configured, sms_outage

from . import turnstile

logger = logging.getLogger("apps.accounts.views")

_allauth_request_code = RequestLoginCodeView.as_api_view(client="browser")
SMS_FAILED_ATTR = "_sokofresh_sms_failed"


def _error(status: int, code: str, message: str, retry_after: int | None = None) -> JsonResponse:
    response = JsonResponse(
        {"status": status, "errors": [{"message": message, "code": code}]}, status=status
    )
    if retry_after is not None:
        response["Retry-After"] = str(retry_after)
    return response


def _limit(scope: str, ident: str) -> int | None:
    """Count one request; return seconds to wait if over the limit, else None."""
    limit, window = parse_rate(settings.LOGIN_CODE_RATE_LIMITS[scope])
    result = hit(f"login_code_{scope}:{ident}", limit, window)
    return None if result.allowed else result.retry_after


def _client_ip(request: HttpRequest) -> str:
    # Same rule as the API throttles (DRF NUM_PROXIES = TRUSTED_PROXY_COUNT, KI-014).
    return BaseThrottle().get_ident(request)


def _phone_from_body(request: HttpRequest) -> tuple[str, bool] | None:
    """(normalised number, whether it was sent in E.164 as allauth requires)."""
    try:
        payload = json.loads(request.body or b"{}")
    except (ValueError, UnicodeDecodeError):
        return None
    phone = payload.get("phone") if isinstance(payload, dict) else None
    if not isinstance(phone, str):
        return None
    try:
        normalised = normalize_kenyan_mobile(phone)
    except InvalidPhoneNumber:
        return None
    # allauth strips surrounding spaces before its E.164 check (ADV-13).
    return normalised, phone.strip() == normalised


def _create_pending_account(phone: str) -> None:
    """S-1: give an unknown number an unverified customer account (idempotent)."""
    if not settings.ACCOUNT_SIGNUP_OPEN:
        return
    user_model = get_user_model()
    # A new code for a still-pending account restarts its 24-hour clock, so the
    # purge never deletes an account while its owner is signing in (SEC-P5-8).
    user_model.objects.filter(phone=phone, pending_first_sign_in=True).update(
        date_joined=timezone.now()
    )
    if user_model.objects.filter(phone=phone).exists():
        return
    try:
        with transaction.atomic():
            user_model.objects.create_user(phone, pending_first_sign_in=True)
    except IntegrityError:
        pass  # created by a parallel request
    else:
        logger.info("Pending customer account created for %s", mask_phone(phone))


@require_http_methods(["POST"])
def request_login_code(request: HttpRequest, *args, **kwargs) -> HttpResponse:
    ip = _client_ip(request)
    if (wait := _limit("ip_pre", ip)) is not None:
        return _error(429, "too_many_requests", "Too many code requests. Try again later.", wait)

    if not turnstile.verify(request.META.get(turnstile.HEADER, ""), ip):
        return _error(400, "turnstile_failed", "Please confirm you are not a robot and try again.")

    for scope in ("ip", "ip_day"):
        if (wait := _limit(scope, ip)) is not None:
            return _error(
                429, "too_many_requests", "Too many code requests. Try again later.", wait
            )

    parsed = _phone_from_body(request)
    if parsed is not None:
        phone, is_e164 = parsed
        for scope in ("phone_short", "phone_day"):
            if (wait := _limit(scope, phone)) is not None:
                return _error(
                    429,
                    "too_many_requests",
                    "Too many codes for this number. Try again later.",
                    wait,
                )
        if not sms_configured() or sms_outage() or budget_remaining() <= 0:
            return _error(
                503, "sms_unavailable", "We can't send codes right now. Please try again later."
            )
        if is_e164:
            # allauth refuses other forms (e.g. "07..."): no pending account for
            # a request that cannot get a code (adversarial note); the limits
            # above still count it under the normalised number.
            _create_pending_account(phone)

    response = _allauth_request_code(request, *args, **kwargs)
    if getattr(request, SMS_FAILED_ATTR, False):
        return _error(
            503, "sms_unavailable", "We can't send codes right now. Please try again later."
        )
    return response

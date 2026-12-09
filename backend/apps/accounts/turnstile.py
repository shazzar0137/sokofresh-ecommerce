"""Cloudflare Turnstile check on sign-in code requests (ADR-0011 item 8, B-8).

The storefront shows the Turnstile widget on the phone step and sends its token
in the ``X-Turnstile-Token`` header. The token is checked here with Cloudflare's
siteverify endpoint (server to server, through ``outbound_client``: HTTPS only,
host allow-list, timeout). Missing, wrong, expired or unverifiable tokens
(including a Cloudflare timeout or error) refuse the request: an SMS costs
money, so the check fails closed.

Development and CI use Cloudflare's published test keys (always pass / always
fail); production refuses to start with them (prod.py).
"""

import logging

import httpx
from django.conf import settings

from apps.core.http import OutboundHostNotAllowed, outbound_client

logger = logging.getLogger("apps.accounts.turnstile")

SITEVERIFY_BASE = "https://challenges.cloudflare.com"
SITEVERIFY_PATH = "/turnstile/v0/siteverify"
HEADER = "HTTP_X_TURNSTILE_TOKEN"
# Cloudflare's published test secret keys
# (https://developers.cloudflare.com/turnstile/troubleshooting/testing/) and the
# answer Cloudflare gives for each. They are answered here without a network
# call, so development and CI work offline. Production refuses them (prod.py).
TEST_SECRET_KEYS = {
    "1x0000000000000000000000000000000AA": True,  # always passes
    "2x0000000000000000000000000000000AA": False,  # always fails
    "3x0000000000000000000000000000000AA": False,  # "token already spent"
}
MAX_TOKEN_LENGTH = 2048  # Cloudflare tokens are at most 2048 characters


def verify(token: str, remote_ip: str | None = None) -> bool:
    """True only when Cloudflare confirms the token for our secret key."""
    if not token or len(token) > MAX_TOKEN_LENGTH:
        return False
    if settings.TURNSTILE_SECRET_KEY in TEST_SECRET_KEYS:
        return TEST_SECRET_KEYS[settings.TURNSTILE_SECRET_KEY]
    data = {"secret": settings.TURNSTILE_SECRET_KEY, "response": token}
    if remote_ip:
        data["remoteip"] = remote_ip
    try:
        with outbound_client(SITEVERIFY_BASE, timeout=settings.TURNSTILE_TIMEOUT_SECONDS) as client:
            response = client.post(SITEVERIFY_PATH, data=data)
        response.raise_for_status()
        body = response.json()
    except (httpx.HTTPError, ValueError, OutboundHostNotAllowed):
        logger.warning("Turnstile check could not be completed; code request refused")
        return False
    if not isinstance(body, dict):
        logger.warning("Turnstile answer was not a JSON object; code request refused")
        return False
    if body.get("success") is True:
        return True
    codes = body.get("error-codes")
    logger.info(
        "Turnstile check failed: %s",
        ",".join(map(str, codes)) if isinstance(codes, list) else "unknown",
    )
    return False

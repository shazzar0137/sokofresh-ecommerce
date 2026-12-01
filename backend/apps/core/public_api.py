"""Shared behaviour for public, read-only storefront endpoints (Phase 4).

- No authentication: the data is the same for everyone, so these views never
  read the session cookie (no ``Vary: Cookie``, cacheable by the storefront).
- Own rate limit ``catalogue`` (per IP, higher than ``anon``). Calls from the
  storefront's own server (Next.js server rendering) carry the shared
  ``X-SokoFresh-Storefront-Key`` and count against a separate
  ``catalogue_storefront`` bucket, so visitors cannot use up the limit that
  every visitor's pages depend on (D-061, KI-022, integration review PERF-2).
  It is an atomic fixed-window counter in PostgreSQL: one statement per
  request, and correct under parallel requests (DRF's cache-based throttle is
  not: review SEC-1/PERF-3).
- ``Cache-Control: public, max-age=30`` on success: prices and stock change
  during the day (B-7), so caches keep them for 30 seconds at most. The basket
  and checkout always re-check on the server.
"""

import hmac
import logging
from datetime import timedelta

from django.conf import settings
from django.db import connection
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.throttling import BaseThrottle, SimpleRateThrottle

from .models import RateLimitCounter

CACHE_SECONDS = 30
logger = logging.getLogger(__name__)
STOREFRONT_KEY_HEADER = "HTTP_X_SOKOFRESH_STOREFRONT_KEY"


def is_storefront_server(request) -> bool:
    """True when the request carries the storefront server's key (D-061)."""
    expected = settings.STOREFRONT_SERVER_KEY
    sent = request.META.get(STOREFRONT_KEY_HEADER, "")
    matched = bool(expected) and hmac.compare_digest(sent.encode(), expected.encode())
    if sent and not matched:
        # A key that is sent but does not match means the two sides are out of
        # step (e.g. rotated on one side only): the storefront then shares the
        # visitor limit. Log it (never the value) so it is visible (review RR-2).
        logger.warning("storefront key header present but not accepted")
    return matched


_INCREMENT_SQL = (
    f"INSERT INTO {RateLimitCounter._meta.db_table} (key, window_start, count) "  # noqa: S608
    "VALUES (%s, %s, 1) "
    "ON CONFLICT (key, window_start) DO UPDATE SET count = "
    f"{RateLimitCounter._meta.db_table}.count + 1 RETURNING count"
)


class AtomicRateThrottle(BaseThrottle):
    """Fixed-window limit from ``DEFAULT_THROTTLE_RATES[scope]`` (e.g. "600/min").

    A fixed window can let up to twice the rate through around a window
    boundary; that is acceptable for public reads.
    """

    scope = "catalogue"
    storefront_scope = "catalogue_storefront"

    def __init__(self) -> None:
        self.window_end = None

    @staticmethod
    def _rate(scope: str) -> tuple[int, int]:
        rate = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"][scope]
        # Same format as DRF ("600/min"); SimpleRateThrottle.THROTTLE_RATES is
        # read so tests can lower the rate the same way as for DRF throttles.
        rate = SimpleRateThrottle.THROTTLE_RATES.get(scope, rate)
        return SimpleRateThrottle.parse_rate(None, rate)

    def allow_request(self, request, view) -> bool:
        if is_storefront_server(request):
            # One bucket for the storefront server, whatever IP it calls from.
            scope, ident = self.storefront_scope, "server"
        else:
            scope, ident = self.scope, self.get_ident(request)
        self.num_requests, self.duration = self._rate(scope)
        now = timezone.now()
        start = int(now.timestamp()) // self.duration * self.duration
        window_start = now.fromtimestamp(start, tz=now.tzinfo)
        self.window_end = window_start + timedelta(seconds=self.duration)
        key = f"{scope}:{ident}"[:200]
        with connection.cursor() as cursor:
            cursor.execute(_INCREMENT_SQL, [key, window_start])
            (count,) = cursor.fetchone()
        return count <= self.num_requests

    def wait(self) -> float | None:
        if self.window_end is None:
            return None
        return max((self.window_end - timezone.now()).total_seconds(), 1.0)


# Kept as the name used by the views.
CatalogueRateThrottle = AtomicRateThrottle


class PublicReadMixin:
    authentication_classes: list = []
    permission_classes = [AllowAny]
    throttle_classes = [CatalogueRateThrottle]
    http_method_names = ["get", "head", "options"]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if 200 <= response.status_code < 300 and request.method in ("GET", "HEAD"):
            response["Cache-Control"] = f"public, max-age={CACHE_SECONDS}"
        else:
            response["Cache-Control"] = "no-store"
        return response

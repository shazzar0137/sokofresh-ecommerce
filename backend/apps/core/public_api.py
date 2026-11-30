"""Shared behaviour for public, read-only storefront endpoints (Phase 4).

- No authentication: the data is the same for everyone, so these views never
  read the session cookie (no ``Vary: Cookie``, cacheable by the storefront).
- Own rate limit ``catalogue`` (per IP, higher than ``anon``) because
  server-rendered storefront pages share the Next.js server's IP (KI-022). It is
  an atomic fixed-window counter in PostgreSQL: one statement per request, and
  correct under parallel requests (DRF's cache-based throttle is not: review
  SEC-1/PERF-3).
- ``Cache-Control: public, max-age=30`` on success: prices and stock change
  during the day (B-7), so caches keep them for 30 seconds at most. The basket
  and checkout always re-check on the server.
"""

from datetime import timedelta

from django.conf import settings
from django.db import connection
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.throttling import BaseThrottle, SimpleRateThrottle

from .models import RateLimitCounter

CACHE_SECONDS = 30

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

    def __init__(self) -> None:
        rate = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"][self.scope]
        # Same format as DRF ("600/min"); SimpleRateThrottle.THROTTLE_RATES is
        # read so tests can lower the rate the same way as for DRF throttles.
        rate = SimpleRateThrottle.THROTTLE_RATES.get(self.scope, rate)
        self.num_requests, self.duration = SimpleRateThrottle.parse_rate(None, rate)
        self.window_end = None

    def allow_request(self, request, view) -> bool:
        now = timezone.now()
        start = int(now.timestamp()) // self.duration * self.duration
        window_start = now.fromtimestamp(start, tz=now.tzinfo)
        self.window_end = window_start + timedelta(seconds=self.duration)
        key = f"{self.scope}:{self.get_ident(request)}"[:200]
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

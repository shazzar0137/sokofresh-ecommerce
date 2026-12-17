"""Atomic fixed-window rate limits in PostgreSQL (the one rate-limit mechanism).

Each call is one ``INSERT … ON CONFLICT … DO UPDATE … RETURNING`` on
``core_ratelimitcounter``: PostgreSQL serialises the increments, so parallel
requests can never exceed the limit (DRF's and allauth's cache-based counters
read, add and write back, and undercounted ~7× under parallel load: Phase 4
review SEC-1, KI-024). Used by the DRF throttles below, the sign-in code
request (apps/accounts/views.py) and the daily SMS budget (apps/notifications).

A fixed window can let up to twice the rate through around a window boundary
(end of one window + start of the next); that is accepted for these limits.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta

from django.db import connection
from django.utils import timezone
from rest_framework.throttling import BaseThrottle, SimpleRateThrottle

from .models import RateLimitCounter

_TABLE = RateLimitCounter._meta.db_table
_INCREMENT_SQL = (
    f"INSERT INTO {_TABLE} (key, window_start, count) VALUES (%s, %s, 1) "  # noqa: S608
    f"ON CONFLICT (key, window_start) DO UPDATE SET count = {_TABLE}.count + 1 "
    "RETURNING count"
)


@dataclass(frozen=True)
class Hit:
    allowed: bool
    count: int
    limit: int
    window_end: datetime

    @property
    def retry_after(self) -> int:
        return max(int((self.window_end - _now()).total_seconds()) + 1, 1)


def _now() -> datetime:
    """The clock used for windows (tests replace it to avoid window-edge flakes)."""
    return timezone.now()


_RATE = re.compile(r"(?P<count>\d+)/(?P<n>\d*)(?P<unit>s|sec|second|m|min|minute|h|hour|d|day)")
_UNIT_SECONDS = {"s": 1, "m": 60, "h": 3600, "d": 86_400}
MAX_WINDOW_SECONDS = 86_400  # purge_expired_cache keeps counters for two of these


def parse_rate(rate: str) -> tuple[int, int]:
    """'30/min' -> (30, 60); '3/600s' -> (3, 600); '10/day' -> (10, 86400).

    Raises ValueError for anything else, a zero count or window, or a window
    longer than a day (checked at start-up, see apps/core/checks.py).
    """
    match = _RATE.fullmatch(rate.strip())
    if match is None:
        raise ValueError(f"Invalid rate {rate!r}; use e.g. '30/min', '3/600s' or '10/day'.")
    window = int(match["n"] or 1) * _UNIT_SECONDS[match["unit"][0]]
    count = int(match["count"])
    if count < 1 or not 1 <= window <= MAX_WINDOW_SECONDS:
        raise ValueError(
            f"Invalid rate {rate!r}: count and window must be positive, window <= 1 day."
        )
    return count, window


def hit(key: str, limit: int, window_seconds: int, *, window_start: datetime | None = None) -> Hit:
    """Count one event for ``key`` in the current window and say if it is allowed.

    ``window_start`` may be given for calendar windows (e.g. the daily SMS
    budget starts at midnight Nairobi time); otherwise windows are aligned to
    multiples of ``window_seconds`` since the epoch.
    """
    if not 1 <= window_seconds <= MAX_WINDOW_SECONDS:
        # purge_expired_cache keeps counters for 2 x MAX_WINDOW_SECONDS (RR-7).
        raise ValueError(f"window_seconds must be 1..{MAX_WINDOW_SECONDS}")
    now = _now()
    if window_start is None:
        start = int(now.timestamp()) // window_seconds * window_seconds
        window_start = datetime.fromtimestamp(start, tz=now.tzinfo)
    with connection.cursor() as cursor:
        cursor.execute(_INCREMENT_SQL, [key[:200], window_start])
        (count,) = cursor.fetchone()
    return Hit(
        allowed=count <= limit,
        count=count,
        limit=limit,
        window_end=window_start + timedelta(seconds=window_seconds),
    )


def current_count(key: str, window_start: datetime) -> int:
    row = RateLimitCounter.objects.filter(key=key[:200], window_start=window_start).first()
    return row.count if row is not None else 0


# --- DRF throttles ---------------------------------------------------------------------


def scope_rate(scope: str) -> tuple[int, int]:
    """Rate for a DRF scope. SimpleRateThrottle.THROTTLE_RATES is read first so
    tests can lower a rate the same way as for DRF's own throttles."""
    from django.conf import settings

    rate = SimpleRateThrottle.THROTTLE_RATES.get(
        scope, settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"][scope]
    )
    return parse_rate(rate)


class AtomicScopeThrottle(BaseThrottle):
    """Base for the API's throttles: ``scope`` names the rate in settings,
    ``ident()`` says whose bucket a request uses (None = not limited here)."""

    scope = ""

    def __init__(self) -> None:
        self._hit: Hit | None = None

    def ident(self, request, view) -> str | None:  # pragma: no cover - interface
        raise NotImplementedError

    def scope_for(self, request) -> str:
        return self.scope

    def allow_request(self, request, view) -> bool:
        ident = self.ident(request, view)
        if ident is None:
            return True
        scope = self.scope_for(request)
        limit, window = scope_rate(scope)
        self._hit = hit(f"{scope}:{ident}", limit, window)
        return self._hit.allowed

    def wait(self) -> float | None:
        return float(self._hit.retry_after) if self._hit is not None else None


class AnonAtomicThrottle(AtomicScopeThrottle):
    """Signed-out visitors, per client IP (replaces DRF's AnonRateThrottle)."""

    scope = "anon"

    def ident(self, request, view) -> str | None:
        if request.user and request.user.is_authenticated:
            return None
        return self.get_ident(request)


class UserAtomicThrottle(AtomicScopeThrottle):
    """Signed-in users, per user (replaces DRF's UserRateThrottle)."""

    scope = "user"

    def ident(self, request, view) -> str | None:
        if request.user and request.user.is_authenticated:
            return f"u{request.user.pk}"
        return None


class BasketWriteThrottle(AtomicScopeThrottle):
    """Basket changes (POST/PATCH/PUT/DELETE), per user or, for guests, per IP.

    Guests are counted per IP, not per session: a new session costs nothing,
    an IP does.
    """

    scope = "basket"

    def ident(self, request, view) -> str | None:
        if request.method in ("GET", "HEAD", "OPTIONS"):
            return None
        if request.user and request.user.is_authenticated:
            return f"u{request.user.pk}"
        return f"ip{self.get_ident(request)}"


class CustomerActionThrottle(AtomicScopeThrottle):
    """Writes of one kind per signed-in customer, the scope named by the view's
    ``customer_action_scope`` (Phase 6: endpoints that call Google, so each
    customer's use is bounded: address saves and the delivery quote)."""

    def scope_for(self, request) -> str:
        return self._scope

    def allow_request(self, request, view) -> bool:
        self._scope = getattr(view, "customer_action_scope", "")
        return super().allow_request(request, view)

    def ident(self, request, view) -> str | None:
        if not self._scope or request.method in ("GET", "HEAD", "OPTIONS"):
            return None
        if request.user and request.user.is_authenticated:
            return f"u{request.user.pk}"
        return None

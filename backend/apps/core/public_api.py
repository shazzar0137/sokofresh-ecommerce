"""Shared behaviour for public, read-only storefront endpoints (Phase 4).

- No authentication: the data is the same for everyone, so these views never
  read the session cookie (no ``Vary: Cookie``, cacheable by the storefront).
- Own rate limit ``catalogue`` (per IP, higher than ``anon``). Calls from the
  storefront's own server (Next.js server rendering) carry the shared
  ``X-SokoFresh-Storefront-Key`` and count against a separate
  ``catalogue_storefront`` bucket, so visitors cannot use up the limit that
  every visitor's pages depend on (D-061, KI-022, integration review PERF-2).
  It is an atomic fixed-window counter in PostgreSQL (``apps/core/ratelimit.py``):
  one statement per request, and correct under parallel requests (DRF's
  cache-based throttle is not: review SEC-1/PERF-3).
- ``Cache-Control: public, max-age=30`` on success: prices and stock change
  during the day (B-7), so caches keep them for 30 seconds at most. The basket
  and checkout always re-check on the server.
"""

import hmac
import logging

from django.conf import settings
from rest_framework.permissions import AllowAny

from .ratelimit import AtomicScopeThrottle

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


class AtomicRateThrottle(AtomicScopeThrottle):
    """Public catalogue reads: per IP, or one shared bucket for the storefront server."""

    scope = "catalogue"
    storefront_scope = "catalogue_storefront"

    @staticmethod
    def _from_storefront(request) -> bool:
        # Checked once per request (the check logs a warning on a wrong key).
        if not hasattr(request, "_sokofresh_storefront"):
            request._sokofresh_storefront = is_storefront_server(request)
        return request._sokofresh_storefront

    def scope_for(self, request) -> str:
        return self.storefront_scope if self._from_storefront(request) else self.scope

    def ident(self, request, view) -> str | None:
        # One bucket for the storefront server, whatever IP it calls from.
        return "server" if self._from_storefront(request) else self.get_ident(request)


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

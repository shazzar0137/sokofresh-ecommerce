"""Shared behaviour for public, read-only storefront endpoints (Phase 4).

- No authentication: the data is the same for everyone, so these views never
  read the session cookie (no ``Vary: Cookie``, cacheable by the storefront).
- Own throttle scope ``catalogue`` (per IP, higher than ``anon``) because
  server-rendered storefront pages share the Next.js server's IP (KI-022).
- ``Cache-Control: public, max-age=30`` on success: prices and stock change
  during the day (B-7), so caches keep them for 30 seconds at most. The basket
  and checkout always re-check on the server.
"""

from rest_framework.permissions import AllowAny
from rest_framework.throttling import SimpleRateThrottle

CACHE_SECONDS = 30


class CatalogueRateThrottle(SimpleRateThrottle):
    scope = "catalogue"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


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

"""Records the signed-in staff user on audit-log entries, for Django admin only.

django-auditlog's own middleware reads ``request.user`` on every request. That
loads the session for every API call and adds ``Vary: Cookie``, which stops the
public catalogue responses from being cached (and costs a query). Staff edit
data only through Django admin, so the actor is needed only there.
"""

from auditlog.context import set_extra_data
from django.conf import settings


class AdminAuditActorMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response
        self.admin_prefix = "/" + settings.ADMIN_URL

    def __call__(self, request):
        if not request.path.startswith(self.admin_prefix):
            return self.get_response(request)
        user = getattr(request, "user", None)
        actor = user if user is not None and user.is_authenticated else None
        # No IP address or port: personal data, and spoofable via headers (KI-014).
        with set_extra_data(
            context_data={"actor": actor, "remote_addr": None, "remote_port": None}
        ):
            return self.get_response(request)


class NoPublicCacheWithCookiesMiddleware:
    """A response that sets a cookie must never be stored by a shared cache.

    Public catalogue responses say ``Cache-Control: public``. If Django's CSRF
    or session middleware adds a cookie on the way out (e.g. a malformed
    ``csrftoken`` was sent), a CDN could hand that cookie to other visitors
    (review API-2). Placed first in MIDDLEWARE so it sees the final response.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        cache_control = response.get("Cache-Control", "")
        if "public" in cache_control and (response.cookies or "Cookie" in response.get("Vary", "")):
            response["Cache-Control"] = "private, no-store"
        return response

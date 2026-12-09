"""Top-level URL configuration.

- /api/v1/      : SokoFresh REST API (ADR-0004)
- /_allauth/    : django-allauth headless sign-in API (ADR-0005)
- ADMIN_URL     : Django admin for staff, at a non-default path (ADR-0008)
"""

from django.conf import settings
from django.contrib import admin
from django.urls import include, path

from apps.accounts.views import request_login_code
from apps.core.views import not_found

DISABLED_ALLAUTH_ROUTES = (
    "account/phone",
    "account/email",
    "account/password/change",
    "auth/email/verify",
    # Password sign-in and password re-authentication: only staff have
    # passwords, and staff sign in on the admin login page, which limits
    # attempts (and gets MFA in Phase 5). These two would be a second,
    # unthrottled-by-us place to guess staff passwords (finding BSEC-2).
    "auth/login",
    "auth/reauthenticate",
    # Re-authentication by code would send SMS without Turnstile or our limits
    # (adversarial ADV-6); SokoFresh does not use re-authentication.
    "auth/reauthenticate/code/request",
    "auth/reauthenticate/code/confirm",
    "auth/reauthenticate/code/resend",
    "auth/email/verify/resend",
    "auth/password/request",
    "auth/password/reset",
    # Phase 5: accounts are created only through the code request below (S-1),
    # after Turnstile and the limits; allauth's sign-up and its phone-verification
    # steps would be a second way in. Code resend is not offered (request again).
    "auth/signup",
    "auth/phone/verify",
    "auth/phone/verify/resend",
    "auth/code/resend",
)

urlpatterns = [
    path("api/v1/", include("config.api_v1")),
    # allauth features SokoFresh does not offer yet are shadowed (404), so they
    # cannot be used to send SMS/email to arbitrary addresses or reset staff
    # passwords (findings SEC-8, RSEC-3). Revisit when each is designed.
    *[path(f"_allauth/browser/v1/{route}", not_found) for route in DISABLED_ALLAUTH_ROUTES],
    # Turnstile, atomic limits, SMS budget and account creation, then allauth.
    path("_allauth/browser/v1/auth/code/request", request_login_code),
    path("_allauth/", include("allauth.headless.urls")),
    path(settings.ADMIN_URL, admin.site.urls),
]

# Errors on /api/ and /_allauth/ paths return RFC 9457 problem details as JSON;
# other paths (Django admin) keep Django's HTML pages. Used when DEBUG=False.
handler400 = "apps.core.views.bad_request"
handler403 = "apps.core.views.permission_denied"
handler404 = "apps.core.views.not_found"
handler500 = "apps.core.views.server_error"

if settings.DEBUG:
    # Uploaded images in local development only; production uses object storage (KI-023).
    from django.conf.urls.static import static

    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)

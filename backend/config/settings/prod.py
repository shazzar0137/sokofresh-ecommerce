"""Production (and staging) settings.

Every value that differs per deployment comes from the host's environment
variables. Missing or unsafe values stop the application from starting, so a
misconfigured server fails safely instead of running insecurely.
"""

import re
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured
from django.utils.module_loading import import_string

from .base import *  # noqa: F403
from .base import (
    ACCOUNT_SIGNUP_OPEN,
    ADMIN_URL,
    AFRICASTALKING_API_KEY,
    AFRICASTALKING_SANDBOX,
    AFRICASTALKING_USERNAME,
    DEFAULT_FROM_EMAIL,
    DEMO_SEED_ALLOWED,
    GEO_BACKEND,
    GOOGLE_MAPS_SERVER_KEY,
    GUEST_BASKET_MAX_IDLE_DAYS,
    MAILERS,
    MEDIA_URL,
    PAYMENT_GATEWAY,
    PHONE_HASH_KEY,
    SECRET_KEY,
    SMS_BACKEND,
    SMS_CI_OUTBOX_FILE,
    SMS_DAILY_BUDGET,
    STOREFRONT_SERVER_KEY,
    TURNSTILE_SECRET_KEY,
    TURNSTILE_SITE_KEY,
    env,
)

DEBUG = False

ALLOWED_HOSTS = [host.strip() for host in env.list("DJANGO_ALLOWED_HOSTS") if host.strip()]
if not ALLOWED_HOSTS:
    raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS must list the site's host names.")
# "*" accepts any Host header and ".example.com" any sub-domain; production
# lists exact host names only (finding BSEC-4).
if any("*" in host or host.startswith(".") for host in ALLOWED_HOSTS):
    raise ImproperlyConfigured(
        "DJANGO_ALLOWED_HOSTS must list exact host names (no '*', no leading '.')."
    )


def _is_exact_https_origin(value: str) -> bool:
    """True for 'https://host' or 'https://host:port' and nothing looser.

    Findings BSEC-6 / ARC-9: a regex alone accepted 'https://.', port 99999 and
    ':443' (browsers never send the default port, so it would never match).
    """
    if value != value.strip().lower():
        return False
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:  # malformed, or port outside 0-65535
        return False
    host = parts.hostname or ""
    labels = host.split(".")
    # Rebuilt from the parsed parts: refuses a path, query, fragment, user,
    # trailing "/", an empty port ("host:") and a padded one (":08443"), none of
    # which a browser's Origin header can ever match (RR-3).
    canonical = f"https://{host}" + (f":{port}" if port is not None else "")
    return (
        parts.scheme == "https"
        and value == canonical
        and len(labels) >= 2
        and not labels[-1].isdigit()  # no IPv4 address (a real TLD is never all digits)
        and all(re.fullmatch(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?", label) for label in labels)
        and port not in (0, 443)
    )


# The browser reaches Django through the Next.js rewrite (ADR-0011 item 3), so
# Django sees its own host name but the browser's Origin (the storefront). The
# storefront origin must be trusted explicitly, or every sign-in POST fails the
# CSRF origin check (Phase 3 integration review INT-1, contract point F-8).
CSRF_TRUSTED_ORIGINS = [o.strip() for o in env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])]
if not CSRF_TRUSTED_ORIGINS or not all(map(_is_exact_https_origin, CSRF_TRUSTED_ORIGINS)):
    raise ImproperlyConfigured(
        "DJANGO_CSRF_TRUSTED_ORIGINS must list the storefront origin(s), for example "
        "'https://www.sokofresh.co.ke' (https, lower case, no path, no wildcard, "
        "no ':443')."
    )

# D-031: staff sign in to admin with a password and a code sent by email
# (apps/core/admin_site.py). Without a working mail server nobody could sign in,
# and a console or in-memory backend would print or keep the codes, so
# production refuses anything but SMTP over TLS with a real sender address.
# (CI's real-stack run sets SMTP values but never signs in to admin, so no
# email is sent there.)
_mail = MAILERS["default"]
_mail_options = _mail.get("OPTIONS", {})
if _mail.get("BACKEND") != "django.core.mail.backends.smtp.EmailBackend":
    raise ImproperlyConfigured(
        "DJANGO_EMAIL_BACKEND must be django.core.mail.backends.smtp.EmailBackend in production: "
        "staff sign-in codes are sent by email (D-031)."
    )
if not _mail_options.get("host") or bool(_mail_options.get("use_tls")) == bool(
    _mail_options.get("use_ssl")
):
    raise ImproperlyConfigured(
        "DJANGO_EMAIL_HOST must be set, with exactly one of DJANGO_EMAIL_USE_TLS / "
        "DJANGO_EMAIL_USE_SSL switched on, so staff sign-in codes can be emailed securely."
    )
_sender_domain = DEFAULT_FROM_EMAIL.rsplit("@", 1)[-1].strip().rstrip(">").lower()
_site_hosts = {h.lower() for h in ALLOWED_HOSTS} | {
    (urlsplit(o).hostname or "").lower() for o in CSRF_TRUSTED_ORIGINS
}
# Kenyan second-level names are public suffixes, never a sender's own domain.
_PUBLIC_SECOND_LEVEL = {"co.ke", "or.ke", "ac.ke", "go.ke", "ne.ke", "sc.ke", "me.ke", "info.ke"}


def _sender_domain_ok(domain: str) -> bool:
    labels = domain.split(".")
    if len(labels) < 2 or not any(ch.isalpha() for ch in domain) or domain in _PUBLIC_SECOND_LEVEL:
        return False
    # The site's own host, or its parent (api.sokofresh.co.ke -> sokofresh.co.ke).
    return any(
        host == domain or (host.endswith("." + domain) and len(labels) >= len(host.split(".")) - 1)
        for host in _site_hosts
    )


if "@" not in DEFAULT_FROM_EMAIL or not _sender_domain_ok(_sender_domain):
    raise ImproperlyConfigured(
        "DJANGO_DEFAULT_FROM_EMAIL must be a real sender address on the site's domain, "
        "e.g. 'SokoFresh <no-reply@sokofresh.co.ke>'."
    )

# Same rules as Django's security.W009 check, enforced at start-up.
if (
    len(SECRET_KEY) < 50
    or len(set(SECRET_KEY)) < 5
    or SECRET_KEY.lower().startswith(("dev-only", "test-only", "django-insecure"))
):
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must be a long, random production value.")

# D-055: the phone-hash key must be its own long secret, so rotating
# DJANGO_SECRET_KEY (e.g. after a leak) does not change stored hashes, and one
# leaked secret does not expose both (reviews DB-3, SEC-5, ARC-10).
_INSECURE_PREFIXES = ("dev-only", "test-only", "django-insecure")
if (
    not env("DJANGO_PHONE_HASH_KEY", default="")
    or PHONE_HASH_KEY.strip() == SECRET_KEY.strip()
    or len(PHONE_HASH_KEY) < 50
    or len(set(PHONE_HASH_KEY)) < 5
    or PHONE_HASH_KEY.strip().lower().startswith(_INSECURE_PREFIXES)  # integration review BSEC-7
):
    raise ImproperlyConfigured(
        "DJANGO_PHONE_HASH_KEY must be set to its own long, random value (not the secret key)."
    )

# D-061: the storefront server's key gives its calls their own rate limit, so
# it must be a real secret of its own (it is also set in the storefront's
# environment as STOREFRONT_SERVER_KEY, never in the browser).
if (
    len(STOREFRONT_SERVER_KEY) < 32
    or len(set(STOREFRONT_SERVER_KEY)) < 5
    or STOREFRONT_SERVER_KEY.strip() in (SECRET_KEY.strip(), PHONE_HASH_KEY.strip())
    or STOREFRONT_SERVER_KEY.strip().lower().startswith(_INSECURE_PREFIXES)
):
    raise ImproperlyConfigured(
        "DJANGO_STOREFRONT_SERVER_KEY must be set to its own random value of 32+ characters "
        "(the same value as the storefront's STOREFRONT_SERVER_KEY)."
    )

# Image URLs in API responses are built from MEDIA_URL. Production Django does
# not serve /media/, so a relative MEDIA_URL gives visitors broken links that
# also reveal the internal backend host (reviews BSEC-6, INT-4, ARC-7, KI-023).
if not MEDIA_URL.startswith("https://") or not MEDIA_URL.endswith("/"):
    raise ImproperlyConfigured(
        "DJANGO_MEDIA_URL must be the public https address of the media files, ending in '/', "
        "for example 'https://media.sokofresh.co.ke/'."
    )

# The demo catalogue command must never run against the live shop (review SEC-6).
if DEMO_SEED_ALLOWED:
    raise ImproperlyConfigured(
        "DJANGO_ALLOW_DEMO_SEED cannot be on with production settings. Seed staging with "
        "development settings and a staging DATABASE_URL instead."
    )

# A short, lower-case path segment ending in "/", not containing "admin".
if not re.fullmatch(r"[a-z0-9][a-z0-9-]{5,}/", ADMIN_URL) or "admin" in ADMIN_URL:
    raise ImproperlyConfigured(
        "DJANGO_ADMIN_URL must be a non-default path like 'staff-x7k2/' "
        "(lower-case letters, digits and dashes, ending in '/', without 'admin')."
    )

try:
    _sms_backend = import_string(SMS_BACKEND)
except ImportError as exc:
    raise ImproperlyConfigured(f"SMS_BACKEND cannot be imported: {SMS_BACKEND!r}") from exc
_TEST_KEY_PREFIXES = ("1x0", "2x0", "3x0")
_ci_simulated_sms = getattr(_sms_backend, "ci_only", False)
if _ci_simulated_sms:
    # Stage A BE-1: the CI file backend runs under production settings only on
    # a CI runner, with an explicit flag, Cloudflare's test keys and no Africa's
    # Talking credentials, so it can never stand in for real SMS on a server.
    if not env.bool("DJANGO_ALLOW_CI_SIMULATED_SMS", default=False):
        raise ImproperlyConfigured(
            "CiFileSmsBackend needs DJANGO_ALLOW_CI_SIMULATED_SMS=true (CI only)."
        )
    if env("CI", default="").lower() != "true":
        raise ImproperlyConfigured("CiFileSmsBackend runs only on a CI runner (CI=true).")
    if not TURNSTILE_SECRET_KEY.startswith(_TEST_KEY_PREFIXES) or not (
        TURNSTILE_SITE_KEY.startswith(_TEST_KEY_PREFIXES)
    ):
        raise ImproperlyConfigured(
            "CiFileSmsBackend cannot be used with real Turnstile keys (CI only)."
        )
    if AFRICASTALKING_API_KEY or AFRICASTALKING_USERNAME:
        raise ImproperlyConfigured(
            "CiFileSmsBackend cannot be used with Africa's Talking credentials (CI only)."
        )
    if not SMS_CI_OUTBOX_FILE.startswith("/"):
        raise ImproperlyConfigured("CiFileSmsBackend needs an absolute SMS_CI_OUTBOX_FILE.")
elif getattr(_sms_backend, "dev_only", True):
    raise ImproperlyConfigured("Development SMS backends cannot be used in production.")
elif env.bool("DJANGO_ALLOW_CI_SIMULATED_SMS", default=False):
    # The CI flag on its own, next to a real provider or real keys, is a
    # misconfiguration: refuse it rather than ignore it (BE-1).
    raise ImproperlyConfigured(
        "DJANGO_ALLOW_CI_SIMULATED_SMS is for CI only (with CiFileSmsBackend)."
    )

# Phase 5 (B-8 to B-10): no paid SMS without Turnstile and a daily budget.
# DJANGO_ALLOW_TURNSTILE_TEST_KEYS exists only for the real-stack CI job (which
# has no Cloudflare account); never set it on a real host.
if env.bool("DJANGO_ALLOW_TURNSTILE_TEST_KEYS", default=False):
    # Never with a backend that can send real, paid SMS (SEC-P5-7, RR-5): only
    # a backend that never sends is allowed with this CI flag.
    if not (getattr(_sms_backend, "never_sends", False) or _ci_simulated_sms):
        raise ImproperlyConfigured(
            "DJANGO_ALLOW_TURNSTILE_TEST_KEYS is for CI only; it cannot be used with "
            "Africa's Talking."
        )
else:
    if not TURNSTILE_SITE_KEY or TURNSTILE_SITE_KEY.startswith(_TEST_KEY_PREFIXES):
        raise ImproperlyConfigured("TURNSTILE_SITE_KEY must be the site's real Turnstile key.")
    if not TURNSTILE_SECRET_KEY or TURNSTILE_SECRET_KEY.startswith(_TEST_KEY_PREFIXES):
        raise ImproperlyConfigured("TURNSTILE_SECRET_KEY must be the site's real Turnstile secret.")
from apps.notifications.sms import AfricasTalkingSmsBackend  # noqa: E402

# D-077 (Stage B R-4): account creation on the first code stays off in
# production until live SMS is approved. It may only be switched on together
# with a backend that really delivers codes: Africa's Talking (live, checked
# below) or the CI-only simulated backend. With any other backend new customers
# would be told a code was sent when none can be.
if ACCOUNT_SIGNUP_OPEN and not (
    issubclass(_sms_backend, AfricasTalkingSmsBackend) or _ci_simulated_sms
):
    raise ImproperlyConfigured(
        "DJANGO_ACCOUNT_SIGNUP_OPEN needs SMS_BACKEND=Africa's Talking (or the CI "
        "simulated backend); it stays off until live SMS is approved (D-077)."
    )
if GUEST_BASKET_MAX_IDLE_DAYS < 1:
    raise ImproperlyConfigured("DJANGO_GUEST_BASKET_MAX_IDLE_DAYS must be 1 or more.")
if SMS_DAILY_BUDGET < 1:
    raise ImproperlyConfigured("SMS_DAILY_BUDGET must be 1 or more.")

if issubclass(_sms_backend, AfricasTalkingSmsBackend):
    if not AFRICASTALKING_USERNAME or not AFRICASTALKING_API_KEY:
        raise ImproperlyConfigured(
            "AFRICASTALKING_USERNAME and AFRICASTALKING_API_KEY are required."
        )
    if AFRICASTALKING_SANDBOX or AFRICASTALKING_USERNAME == "sandbox":
        raise ImproperlyConfigured(
            "Production cannot use the Africa's Talking sandbox (AFRICASTALKING_SANDBOX=false)."
        )

# Required: how many proxies (Cloudflare, host load balancer) sit in front of
# Django. Wrong values either let clients spoof their IP or make all users share
# one IP for rate limits, so there is no default.
TRUSTED_PROXY_COUNT = env.int("DJANGO_TRUSTED_PROXY_COUNT")
if TRUSTED_PROXY_COUNT < 0:
    raise ImproperlyConfigured("DJANGO_TRUSTED_PROXY_COUNT must be 0 or more.")
ALLAUTH_TRUSTED_PROXY_COUNT = TRUSTED_PROXY_COUNT
REST_FRAMEWORK = {**REST_FRAMEWORK, "NUM_PROXIES": TRUSTED_PROXY_COUNT}  # noqa: F405

# HTTPS everywhere (TLS terminates at Cloudflare / the host's proxy). The proxy
# must overwrite X-Forwarded-Proto, and the app must not be reachable directly.
SECURE_SSL_REDIRECT = env.bool("DJANGO_SECURE_SSL_REDIRECT", default=True)
if env.bool("DJANGO_BEHIND_TLS_PROXY", default=True):
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
# Start with one hour; raise to a year (31536000) once HTTPS is confirmed stable.
SECURE_HSTS_SECONDS = env.int("DJANGO_SECURE_HSTS_SECONDS", default=3600)
SECURE_HSTS_INCLUDE_SUBDOMAINS = env.bool("DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS", default=False)
SECURE_HSTS_PRELOAD = False

# Deliberate, documented choices (backend/documentation/security/SECURITY.md):
# - W005: subdomains are not yet all HTTPS-only by decision; enable with
#   DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS once the domain plan is final.
# - W021: HSTS preload is a long-term commitment; not submitted before launch.
SILENCED_SYSTEM_CHECKS = ["security.W005", "security.W021"]

API_DOCS_ENABLED = False

# Phase 6 (ADR-0013): the address pin check and fast-delivery estimate need
# Google. The fake (no network) is refused, except on a CI runner with an
# explicit flag and no real key (the real-stack job runs production settings).
try:
    _geo_backend = import_string(GEO_BACKEND)
except ImportError as exc:
    raise ImproperlyConfigured(f"GEO_BACKEND cannot be imported: {GEO_BACKEND!r}") from exc
_ci_fake_geo = env.bool("DJANGO_ALLOW_CI_FAKE_GEO", default=False)
if getattr(_geo_backend, "never_calls_google", False):
    if not (_ci_fake_geo and env("CI", default="").lower() == "true"):
        raise ImproperlyConfigured(
            "GEO_BACKEND must be apps.delivery.geo.GoogleGeoService in production "
            "(the fake is allowed only on a CI runner with DJANGO_ALLOW_CI_FAKE_GEO=true)."
        )
    if GOOGLE_MAPS_SERVER_KEY:
        raise ImproperlyConfigured("The fake GEO_BACKEND cannot be used with a real Google key.")
else:
    if _ci_fake_geo:
        raise ImproperlyConfigured("DJANGO_ALLOW_CI_FAKE_GEO is for CI only (with the fake).")
    if not GOOGLE_MAPS_SERVER_KEY:
        raise ImproperlyConfigured(
            "DJANGO_GOOGLE_MAPS_SERVER_KEY must be set (server-side Maps key)."
        )

# Phase 7 B1 (ADR-0012): payments are checked by staff. A test-only gateway (it
# exists for tests and development) is refused, with no CI exception.
try:
    _payment_gateway = import_string(PAYMENT_GATEWAY)
except ImportError as exc:
    raise ImproperlyConfigured(f"PAYMENT_GATEWAY cannot be imported: {PAYMENT_GATEWAY!r}") from exc
if getattr(_payment_gateway, "test_only", True):
    raise ImproperlyConfigured(
        "PAYMENT_GATEWAY must be apps.payments.gateway.ManualPochiGateway in production "
        f"({PAYMENT_GATEWAY!r} is for tests and development only)."
    )

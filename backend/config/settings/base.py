"""Settings shared by every environment.

Environment-specific files (dev.py, test.py, prod.py) import everything from here
and override only what differs. Secrets and anything that changes between
environments come from environment variables (django-environ, ADR-0010); nothing
secret is written in this file.
"""

from pathlib import Path

import environ
from django.utils.csp import CSP

# backend/ (the folder that holds manage.py)
BASE_DIR = Path(__file__).resolve().parent.parent.parent
# Repository root (one level above backend/)
REPO_DIR = BASE_DIR.parent

env = environ.Env()

# backend/.env (development only) is read by config/settings/_env.py, which
# dev.py and test.py import first. Production reads only real environment
# variables (re-review finding RQA-3).

# --- Core -------------------------------------------------------------------

SECRET_KEY = env("DJANGO_SECRET_KEY")
# Key for the one-way hash kept when an account's phone number is cleared
# (D-055, apps/accounts/services.py). Defaults to SECRET_KEY; set its own value
# so that rotating SECRET_KEY does not change the hashes.
PHONE_HASH_KEY = env("DJANGO_PHONE_HASH_KEY", default=SECRET_KEY)
# Shared secret the storefront's server sends on its server-to-server calls
# (header X-SokoFresh-Storefront-Key), so Django can give them their own rate
# limit (D-061). Empty: no request is treated as the storefront server.
# Stripped like the frontend does, so stray spaces cannot silently break the match (review RR-2).
STOREFRONT_SERVER_KEY = env("DJANGO_STOREFRONT_SERVER_KEY", default="").strip()
DEBUG = False
ALLOWED_HOSTS: list[str] = env.list("DJANGO_ALLOWED_HOSTS", default=[])

INSTALLED_APPS = [
    # Django admin: password and second step on the admin page (apps/core/admin_site.py).
    "apps.core.admin_site.SokoFreshAdminConfig",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # PostgreSQL trigram search for products (ADR-0003, FR-05).
    "django.contrib.postgres",
    # Third party (ADR-0002, 0004, 0005, 0010)
    "rest_framework",
    "drf_spectacular",
    "allauth",
    "allauth.account",
    # Audit log of staff edits to catalogue, prices and settings (ADR-0010, FR-64).
    "auditlog",
    "allauth.headless",
    "django_tasks_db",
    # Staff two-step sign-in for Django admin: emailed codes (D-031, D-081, ADR-0015).
    "django_otp",
    "django_otp.plugins.otp_email",
    # SokoFresh apps (ADR-0011 item 4: ten apps, one modular monolith)
    "apps.core",
    "apps.accounts",
    "apps.catalogue",
    "apps.inventory",
    "apps.basket",
    "apps.orders",
    "apps.payments",
    "apps.delivery",
    "apps.notifications",
    "apps.store",
]

MIDDLEWARE = [
    # First, so it sees the final response (cookies added by later middleware).
    "apps.core.middleware.NoPublicCacheWithCookiesMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    # Marks request.user as verified by a second step (staff admin sign-in, D-031).
    "django_otp.middleware.OTPMiddleware",
    # Records which staff user made each audited change (admin pages only).
    "apps.core.middleware.AdminAuditActorMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "allauth.account.middleware.AccountMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# --- Database (ADR-0003: PostgreSQL; Neon in development) ---------------------

# Example: postgres://user:password@host:5432/dbname?sslmode=require
DATABASES = {"default": env.db("DATABASE_URL")}
DATABASES["default"]["CONN_MAX_AGE"] = env.int("DATABASE_CONN_MAX_AGE", default=60)
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True
# Set when DATABASE_URL points at a transaction-mode pooler (Neon "-pooler" host):
# server-side cursors do not work through PgBouncer in transaction mode.
DATABASES["default"]["DISABLE_SERVER_SIDE_CURSORS"] = env.bool(
    "DATABASE_TRANSACTION_POOLER", default=False
)

# Shared cache (allauth's own rate limits, e.g. admin login, and the SMS outage
# flag need one cache for all processes; the API limits use the atomic
# PostgreSQL counter in apps/core/ratelimit.py). Database cache: no Redis
# needed (ADR-0010).
# The table is created by migration core.0001. Django's default limit (300
# entries) let a burst of throttle keys evict the sign-in rate-limit counters
# (review findings PERF-1 / DB-2), so the limit is set far above normal use.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "sokofresh_cache",
        # 100,000 rows (~40 MB) keeps the per-write COUNT(*) cheap and the table
        # small on Neon; expired rows are removed by `manage.py purge_expired_cache`
        # (run by host cron, ADR-0011 item 9). Residual risk: a flood from many
        # IPs can still evict counters; Turnstile and the SMS budget (Phase 5) limit it (KI-012).
        "OPTIONS": {"MAX_ENTRIES": 100_000, "CULL_FREQUENCY": 4},
    }
}

# Number of trusted reverse proxies in front of Django (Cloudflare, the host's
# load balancer). Rate limits read the client IP from X-Forwarded-For only past
# this many proxies; with 0 the header is ignored, so it cannot be spoofed.
TRUSTED_PROXY_COUNT = env.int("DJANGO_TRUSTED_PROXY_COUNT", default=0)
ALLAUTH_TRUSTED_PROXY_COUNT = TRUSTED_PROXY_COUNT

# --- Users, authentication and sessions (ADR-0005) ----------------------------

AUTH_USER_MODEL = "accounts.User"

AUTHENTICATION_BACKENDS = [
    "django.contrib.auth.backends.ModelBackend",
    "allauth.account.auth_backends.AuthenticationBackend",
]

# Staff passwords (customers sign in with phone + code and have no password).
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 60 * 60 * 24 * 14  # 14 days
# The frontend reads the CSRF cookie and sends it back as a header (allauth
# headless browser flow), so this cookie cannot be HttpOnly.
CSRF_COOKIE_HTTPONLY = False
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_TRUSTED_ORIGINS: list[str] = env.list("DJANGO_CSRF_TRUSTED_ORIGINS", default=[])
CSRF_FAILURE_VIEW = "apps.core.views.csrf_failure"

# django-allauth: phone number + one-time code, headless browser client only.
ACCOUNT_ADAPTER = "apps.accounts.adapter.AccountAdapter"
ACCOUNT_LOGIN_METHODS = {"phone"}
ACCOUNT_SIGNUP_FIELDS = ["phone*"]
ACCOUNT_USER_MODEL_USERNAME_FIELD = None
ACCOUNT_USER_MODEL_EMAIL_FIELD = None
ACCOUNT_LOGIN_BY_CODE_ENABLED = True
ACCOUNT_LOGIN_BY_CODE_TIMEOUT = 5 * 60
ACCOUNT_LOGIN_BY_CODE_MAX_ATTEMPTS = 3
ACCOUNT_LOGIN_BY_CODE_FORMAT = {"numeric": True, "length": 6, "dashed": False}
ACCOUNT_PHONE_VERIFICATION_ENABLED = True
ACCOUNT_PHONE_VERIFICATION_CODE_FORMAT = {"numeric": True, "length": 6, "dashed": False}
ACCOUNT_PHONE_VERIFICATION_TIMEOUT = 5 * 60  # same as login codes (the SMS text says so)
# S-1, approved (D-077): the first successful sign-in code creates the customer
# account, through the code-request view (apps/accounts/views.py) after
# Turnstile and the limits; allauth's own sign-up endpoint stays disabled
# (config/urls.py). **Off by default in production until live SMS is approved**
# (D-077); prod.py refuses it without a delivering SMS backend. Development and
# tests switch it on.
ACCOUNT_SIGNUP_OPEN = env.bool("DJANGO_ACCOUNT_SIGNUP_OPEN", default=False)
ACCOUNT_PREVENT_ENUMERATION = True
# Tighter than allauth's defaults for SMS codes (each code costs money and is a
# target for SMS-pumping fraud). The per-IP limit stays generous because many
# Kenyan mobile users share carrier IP addresses. Since Phase 5 the code-request
# view checks Turnstile and the atomic LOGIN_CODE_RATE_LIMITS first; allauth's
# request_login_code entry below is a backstop with the same default numbers.
# Raising LOGIN_CODE_RATE_LIMITS above it has no effect (ARCH-2): change both.
ACCOUNT_RATE_LIMITS = {
    "request_login_code": "30/m/ip,3/10m/key,10/d/key",
    "login": "30/m/ip",
    "change_phone": "1/m/user,3/d/user",
    # Django admin password attempts (apps/core/admin_site.py, BSEC-1): per IP
    # and per phone number; a successful login clears the account counter only. Two admins (D-031)
    # need far fewer than this.
    "admin_login_account": "5/15m/key",
    "admin_login_ip": "10/m/ip,30/h/ip",
}
HEADLESS_ONLY = True
HEADLESS_CLIENTS = ("browser",)
HEADLESS_SERVE_SPECIFICATION = False

# --- API (ADR-0004) --------------------------------------------------------------

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        # Session cookie set by allauth; DRF enforces CSRF for authenticated
        # session requests.
        "apps.core.authentication.SessionAuthentication",
    ],
    # Deny by default: each public endpoint opts in with AllowAny.
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.PageNumberPagination",
    "PAGE_SIZE": 24,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "apps.core.exceptions.problem_details_exception_handler",
    # Must match TRUSTED_PROXY_COUNT (None would make DRF trust any X-Forwarded-For).
    "NUM_PROXIES": TRUSTED_PROXY_COUNT,
    # Atomic PostgreSQL counters (apps/core/ratelimit.py), not DRF's cache-based
    # throttles, which undercount parallel requests (KI-024, Phase 5).
    "DEFAULT_THROTTLE_CLASSES": [
        "apps.core.ratelimit.AnonAtomicThrottle",
        "apps.core.ratelimit.UserAtomicThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": env("DJANGO_THROTTLE_ANON", default="120/min"),
        "user": env("DJANGO_THROTTLE_USER", default="240/min"),
        # Basket changes per signed-in user, or per IP for guests (Phase 5).
        "basket": env("DJANGO_THROTTLE_BASKET", default="60/min"),
        # Per customer, for endpoints that call Google (Phase 6, v0.4.0 review):
        # saving or moving an address (Geocoding) and the delivery quote (Routes).
        "address_write": env("DJANGO_THROTTLE_ADDRESS_WRITE", default="20/hour"),
        "delivery_quote": env("DJANGO_THROTTLE_DELIVERY_QUOTE", default="60/hour"),
        # Placing orders per customer (WS-3 review SEC-101): each order holds stock
        # and a slot place, so one account cannot hold everything. Refused attempts
        # count too.
        "order_place": env("DJANGO_THROTTLE_ORDER_PLACE", default="10/hour"),
        # M-Pesa codes sent per customer (Phase 7, contract v0.5.0).
        "payment_submit": env("DJANGO_THROTTLE_PAYMENT_SUBMIT", default="10/hour"),
        # Public catalogue reads (Phase 4). Server-rendered storefront pages share
        # the Next.js server's IP address, so this per-IP limit is higher (KI-022).
        "catalogue": env("DJANGO_THROTTLE_CATALOGUE", default="600/min"),
        # The storefront's own server (Next.js server rendering), recognised by
        # DJANGO_STOREFRONT_SERVER_KEY, gets its own bucket so one visitor
        # cannot use up the limit every visitor's pages depend on (D-061,
        # Phase 4 integration review PERF-2). Its calls are cached for 30 s.
        "catalogue_storefront": env("DJANGO_THROTTLE_CATALOGUE_STOREFRONT", default="6000/min"),
    },
}

SPECTACULAR_SETTINGS = {
    "TITLE": "SokoFresh API",
    "DESCRIPTION": (
        "REST API for the SokoFresh storefront and rider screens. Generated from the "
        "Django code by drf-spectacular; do not edit the generated file by hand. "
        "Sign-in endpoints are provided by django-allauth headless under /_allauth/; "
        "they are not in this file. Their paths, payloads and errors are documented "
        "and pinned by tests in shared/documentation/CONTRACTS.md (Phase 5)."
    ),
    "VERSION": "0.5.1",
    "SCHEMA_PATH_PREFIX": r"/api/v1",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    "ENUM_NAME_OVERRIDES": {
        "HealthStatusEnum": ["ok"],
        # Basket line kind, also used by basket_merged.items_not_merged (v0.3.3).
        "BasketLineKindEnum": ["product", "meal_kit"],
        # Orders (v0.4.0).
        "OrderStatusEnum": "apps.orders.serializers.ORDER_STATUSES",
        # Payments (v0.5.0).
        "PaymentStatusEnum": "apps.orders.serializers.PAYMENT_STATUSES",
        "PaymentMethodEnum": "apps.orders.serializers.PAYMENT_METHODS",
        "SourceKindEnum": "apps.catalogue.models.Source.Kind",
        "DeliveryModeEnum": "apps.delivery.models.DeliveryZone.Mode",
        "DeliveryCountyEnum": "apps.delivery.models.DeliveryZone.County",
        "TileToneEnum": "apps.catalogue.models.TileTone",
    },
    "POSTPROCESSING_HOOKS": [
        "drf_spectacular.hooks.postprocess_schema_enums",
        "apps.core.openapi.add_problem_details_responses",
    ],
}

# --- Background tasks (Django 6 Tasks + django-tasks-db, ADR-0010) -------------

TASKS = {"default": {"BACKEND": "django_tasks_db.DatabaseBackend"}}

# --- Notifications ---------------------------------------------------------------

# Dotted path of the SMS backend. Production refuses development backends
# (see prod.py). Africa's Talking: apps.notifications.sms.AfricasTalkingSmsBackend.
SMS_BACKEND = env("SMS_BACKEND", default="apps.notifications.sms.DisabledSmsBackend").strip()
# Africa's Talking (B-3, D-065). The key is never in the repository: the owner
# sets it in their own environment. Username "sandbox" for the sandbox.
AFRICASTALKING_USERNAME = env("AFRICASTALKING_USERNAME", default="")
AFRICASTALKING_API_KEY = env("AFRICASTALKING_API_KEY", default="")
AFRICASTALKING_SANDBOX = env.bool("AFRICASTALKING_SANDBOX", default=True)
AFRICASTALKING_SENDER_ID = env("AFRICASTALKING_SENDER_ID", default="")
AFRICASTALKING_TIMEOUT_SECONDS = env.float("AFRICASTALKING_TIMEOUT_SECONDS", default=10.0)
# Most SMS sent per calendar day (Africa/Nairobi), all messages together
# (KI-012, B-9). Owner to confirm the production value.
SMS_DAILY_BUDGET = env.int("SMS_DAILY_BUDGET", default=500)
# Real-stack CI only: file for apps.notifications.sms.CiFileSmsBackend (BE-1).
SMS_CI_OUTBOX_FILE = env("SMS_CI_OUTBOX_FILE", default="")

# --- Sign-in code requests (B-8 to B-10) ------------------------------------------

# Cloudflare Turnstile. Defaults are Cloudflare's published test keys (always
# pass); production refuses them (prod.py).
TURNSTILE_SITE_KEY = env("TURNSTILE_SITE_KEY", default="1x00000000000000000000AA")
TURNSTILE_SECRET_KEY = env("TURNSTILE_SECRET_KEY", default="1x0000000000000000000000000000000AA")
TURNSTILE_TIMEOUT_SECONDS = env.float("TURNSTILE_TIMEOUT_SECONDS", default=5.0)
# Atomic limits on POST /_allauth/browser/v1/auth/code/request, checked before
# allauth's own (cache-based) limits: per client IP, and per phone number.
LOGIN_CODE_RATE_LIMITS = {
    # Before Turnstile: only a high cap (shared carrier IPs, SEC-P5-5).
    "ip_pre": env("DJANGO_LOGIN_CODE_LIMIT_IP_PRE", default="300/min"),
    # After Turnstile passed.
    "ip": env("DJANGO_LOGIN_CODE_LIMIT_IP", default="30/min"),
    # One address's share of the daily SMS budget (adversarial ADV-2): 50 of
    # the default 500, so one address cannot use it all up.
    "ip_day": env("DJANGO_LOGIN_CODE_LIMIT_IP_DAY", default="50/day"),
    "phone_short": env("DJANGO_LOGIN_CODE_LIMIT_PHONE", default="3/600s"),
    "phone_day": env("DJANGO_LOGIN_CODE_LIMIT_PHONE_DAY", default="10/day"),
}
# Customer accounts created by a code request but never confirmed are deleted
# after this many hours (purge_unverified_accounts).
UNVERIFIED_ACCOUNT_MAX_AGE_HOURS = 24
# D-078: a guest basket lives this many days since its LAST change. The one
# setting drives both the guest session's lifetime (refreshed on every basket
# write, apps/basket/views.py) and purge_guest_baskets. Signed-in sessions keep
# SESSION_COOKIE_AGE.
GUEST_BASKET_MAX_IDLE_DAYS = env.int("DJANGO_GUEST_BASKET_MAX_IDLE_DAYS", default=30)

# --- Outbound HTTP (SSRF protection: only these hosts may be called) -----------

# The providers SokoFresh calls are always allowed; OUTBOUND_HTTP_ALLOWED_HOSTS
# adds more (e.g. for a test).
OUTBOUND_HTTP_ALLOWED_HOSTS: list[str] = [
    "challenges.cloudflare.com",  # Turnstile siteverify
    "api.africastalking.com",  # SMS, live
    "api.sandbox.africastalking.com",  # SMS, sandbox
    "maps.googleapis.com",  # Geocoding (address pin check, Phase 6)
    "routes.googleapis.com",  # Routes (fast-delivery estimate, Phase 6)
    *env.list("OUTBOUND_HTTP_ALLOWED_HOSTS", default=[]),
]
OUTBOUND_HTTP_TIMEOUT_SECONDS = env.float("OUTBOUND_HTTP_TIMEOUT_SECONDS", default=10.0)

# --- Maps (Phase 6, ADR-0013): only apps.delivery.geo calls Google ------------------
# Development and tests use the fake (no network). Production needs
# GoogleGeoService and a server key (prod.py); CI may use the fake under a flag.
GEO_BACKEND = env("GEO_BACKEND", default="apps.delivery.geo.FakeGeoService").strip()
# D-098 (KI-043): catalogue reads return overdue pay-now holds at most this often
# per process (basket writes and the quote always check). apps/orders/lazy_expiry.py
LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS = env.int(
    "DJANGO_LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS", default=30
)

# --- Payments (Phase 7 B1, ADR-0012): Pochi la Biashara checked by staff ----------
# apps/payments/gateway.py. Production refuses test-only gateways (prod.py).
PAYMENT_GATEWAY = env(
    "DJANGO_PAYMENT_GATEWAY", default="apps.payments.gateway.ManualPochiGateway"
).strip()

# Environment variable DJANGO_GOOGLE_MAPS_SERVER_KEY (plan Appendix A step 7).
GOOGLE_MAPS_SERVER_KEY = env("DJANGO_GOOGLE_MAPS_SERVER_KEY", default="")

# --- Security headers --------------------------------------------------------------

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"

# Content Security Policy for responses Django serves (API JSON and Django admin).
# The storefront's own CSP is set by Next.js (risk R-9).
SECURE_CSP = {
    "default-src": [CSP.SELF],
    "img-src": [CSP.SELF, "data:"],
    "object-src": [CSP.NONE],
    "base-uri": [CSP.SELF],
    "frame-ancestors": [CSP.NONE],
    "form-action": [CSP.SELF],
}

# Django admin lives at a non-default path (ADR-0008, proposal §7).
ADMIN_URL = env("DJANGO_ADMIN_URL", default="admin/")
# A staff admin sign-in lasts 12 hours (owner, Phase 6 WS-1); customers keep SESSION_COOKIE_AGE.
STAFF_SESSION_SECONDS = 12 * 60 * 60

# --- Email (staff sign-in codes; receipts later) ---------------------------------
# Production needs a real SMTP server (Resend is the planned provider); prod.py
# refuses to start without one, because staff cannot sign in to admin without
# their emailed code. Development prints emails to the console; tests use
# Django's in-memory outbox.
_SMTP_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
_EMAIL_BACKEND = env(
    "DJANGO_EMAIL_BACKEND", default="django.core.mail.backends.console.EmailBackend"
)
# Django 6.1 mailers (the older EMAIL_HOST-style settings are deprecated).
MAILERS = {
    "default": {
        "BACKEND": _EMAIL_BACKEND,
        "OPTIONS": (
            {
                "host": env("DJANGO_EMAIL_HOST", default=""),
                "port": env.int("DJANGO_EMAIL_PORT", default=587),
                "username": env("DJANGO_EMAIL_HOST_USER", default=""),
                "password": env("DJANGO_EMAIL_HOST_PASSWORD", default=""),
                "use_tls": env.bool("DJANGO_EMAIL_USE_TLS", default=True),
                "use_ssl": env.bool("DJANGO_EMAIL_USE_SSL", default=False),
                "timeout": 10,
            }
            if _EMAIL_BACKEND == _SMTP_BACKEND
            else {}
        ),
    }
}
DEFAULT_FROM_EMAIL = env("DJANGO_DEFAULT_FROM_EMAIL", default="SokoFresh <no-reply@localhost>")
SERVER_EMAIL = DEFAULT_FROM_EMAIL

# django-otp: emailed staff codes are 6 digits, valid 5 minutes, one use; a new
# code at most once a minute; wrong codes slow down each further try.
OTP_EMAIL_SENDER = DEFAULT_FROM_EMAIL
OTP_EMAIL_SUBJECT = "Your SokoFresh staff sign-in code"
OTP_EMAIL_BODY_TEMPLATE = (
    "Your SokoFresh staff sign-in code is {{ token }}.\n\n"
    "It works once, for 5 minutes. If you did not just try to sign in to the "
    "SokoFresh staff pages, tell the owner straight away.\n"
)
OTP_EMAIL_TOKEN_VALIDITY = 5 * 60
OTP_EMAIL_COOLDOWN_DURATION = 60
OTP_EMAIL_THROTTLE_FACTOR = 1

# Interactive API docs (Swagger UI) are served only where a settings file enables them.
API_DOCS_ENABLED = False

# --- Internationalisation -------------------------------------------------------

LANGUAGE_CODE = "en"
TIME_ZONE = "Africa/Nairobi"
USE_I18N = True
USE_TZ = True

# --- Static files (Django admin) ------------------------------------------------

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# --- Uploaded files (product and meal-kit images) ---------------------------------

# Local disk in development. Production needs object storage (Cloudflare R2 via
# django-storages, ADR-0007/0010) before deployment: see KI-023.
MEDIA_URL = env("DJANGO_MEDIA_URL", default="/media/")
MEDIA_ROOT = env.path("DJANGO_MEDIA_ROOT", default=BASE_DIR / "media")
# Images are checked in apps/catalogue/images.py (type, size, pixel count).
FILE_UPLOAD_MAX_MEMORY_SIZE = 2_621_440  # 2.5 MB (Django's default), larger go to disk
DATA_UPLOAD_MAX_MEMORY_SIZE = 2_621_440

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Demo catalogue command (seed_demo_catalogue). Off unless DJANGO_ALLOW_DEMO_SEED
# is true: on by default in development and tests; on a server only for staging.
# The command never changes rows that staff created.
DEMO_SEED_ALLOWED = env.bool("DJANGO_ALLOW_DEMO_SEED", default=False)

# --- Audit log (django-auditlog) ---------------------------------------------------

# Changes are stored as JSON. The client IP is not stored: it would be personal
# data, and behind the proxy chain it can be spoofed (KI-014).
AUDITLOG_STORE_JSON_CHANGES = True
AUDITLOG_DISABLE_REMOTE_ADDR = True
# Which models are audited: apps/store/audit.py.

# --- Logging ---------------------------------------------------------------------

LOG_LEVEL = env("DJANGO_LOG_LEVEL", default="INFO")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {
        # Masks phone numbers and one-time codes before anything is written.
        "redact_personal_data": {"()": "apps.core.logging.RedactPersonalDataFilter"},
    },
    "formatters": {
        # Redacts the complete output, including tracebacks.
        "standard": {
            "()": "apps.core.logging.RedactingFormatter",
            "format": "%(asctime)s %(levelname)s %(name)s %(message)s",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "standard",
            "filters": ["redact_personal_data"],
        },
    },
    "root": {"handlers": ["console"], "level": LOG_LEVEL},
    "loggers": {
        "django": {"handlers": ["console"], "level": LOG_LEVEL, "propagate": False},
        "django.security": {"handlers": ["console"], "level": "WARNING", "propagate": False},
        "apps": {"handlers": ["console"], "level": LOG_LEVEL, "propagate": False},
        # Outbound request URLs can carry tokens; log them only on problems.
        "httpx": {"handlers": ["console"], "level": "WARNING", "propagate": False},
        "httpcore": {"handlers": ["console"], "level": "WARNING", "propagate": False},
    },
}

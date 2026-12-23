"""Configuration: the right apps, safe defaults, and production refusing unsafe values."""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from django.conf import settings

BACKEND_DIR = Path(__file__).resolve().parents[2]

TEN_APPS = [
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

# A complete, valid production configuration (fake values; nothing real).
PROD_ENV = {
    "DJANGO_SETTINGS_MODULE": "config.settings.prod",
    # Maps (Phase 6): the real backend with a placeholder key (nothing is called).
    "GEO_BACKEND": "apps.delivery.geo.GoogleGeoService",
    "DJANGO_GOOGLE_MAPS_SERVER_KEY": "test-placeholder-not-a-real-key",
    "DJANGO_SECRET_KEY": "x" * 20 + "prod-like-random-value-for-tests-only" + "y" * 20,
    "DJANGO_PHONE_HASH_KEY": "p" * 20 + "phone-hash-key-for-tests-only-not-real" + "q" * 20,
    "DJANGO_ALLOWED_HOSTS": "api.sokofresh.example",
    "DJANGO_ADMIN_URL": "staff-test-path/",
    "DATABASE_URL": "postgres://u:p@localhost:5432/unused",
    "DJANGO_TRUSTED_PROXY_COUNT": "1",
    "DJANGO_CSRF_TRUSTED_ORIGINS": "https://www.sokofresh.example",
    # Staff sign-in codes are emailed (D-031): SMTP over TLS, real sender (nothing is sent).
    "DJANGO_EMAIL_BACKEND": "django.core.mail.backends.smtp.EmailBackend",
    "DJANGO_EMAIL_HOST": "smtp.sokofresh.example",
    "DJANGO_DEFAULT_FROM_EMAIL": "SokoFresh <no-reply@sokofresh.example>",
    "DJANGO_STOREFRONT_SERVER_KEY": "s" * 10 + "storefront-server-key-not-real" + "t" * 10,
    "DJANGO_MEDIA_URL": "https://media.sokofresh.example/",
    # Not real keys: shaped like production ones (not Cloudflare's test keys).
    "TURNSTILE_SITE_KEY": "0x4AAAAAAAnot-a-real-site-key",
    "TURNSTILE_SECRET_KEY": "0x4AAAAAAAnot-a-real-secret-key-for-tests",
}


def run_manage(*args: str, env_overrides: dict[str, str]) -> subprocess.CompletedProcess:
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("DJANGO_", "SMS_", "TURNSTILE_", "AFRICASTALKING_", "GEO_", "GOOGLE_"))
        and k != "CI"
    }
    env.update(env_overrides)
    return subprocess.run(  # noqa: S603 - fixed arguments, test only
        [sys.executable, "manage.py", *args],
        cwd=BACKEND_DIR,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )


def test_the_ten_apps_are_installed_in_order():
    installed = [a for a in settings.INSTALLED_APPS if a.startswith("apps.") and a.count(".") == 1]
    assert installed == TEN_APPS


def test_core_security_defaults():
    assert settings.AUTH_USER_MODEL == "accounts.User"
    assert settings.DEBUG is False
    assert settings.SESSION_COOKIE_HTTPONLY is True
    assert settings.SESSION_COOKIE_SAMESITE == "Lax"
    assert settings.X_FRAME_OPTIONS == "DENY"
    assert settings.REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"] == [
        "rest_framework.permissions.IsAuthenticated"
    ]
    assert settings.HEADLESS_ONLY is True
    assert settings.ACCOUNT_LOGIN_METHODS == {"phone"}


def test_tests_use_postgresql():
    assert settings.DATABASES["default"]["ENGINE"] == "django.db.backends.postgresql"


def test_production_settings_pass_the_deploy_checklist():
    result = run_manage("check", "--deploy", "--fail-level", "WARNING", env_overrides=PROD_ENV)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize(
    ("override", "message"),
    [
        ({"DJANGO_SECRET_KEY": "short"}, "DJANGO_SECRET_KEY must be"),
        ({"DJANGO_SECRET_KEY": "dev-only-" + "x" * 60}, "DJANGO_SECRET_KEY must be"),
        ({"DJANGO_SECRET_KEY": "a" * 60}, "DJANGO_SECRET_KEY must be"),
        ({"DJANGO_SECRET_KEY": "django-insecure-" + "abcdef123" * 6}, "DJANGO_SECRET_KEY must be"),
        ({"DJANGO_ALLOWED_HOSTS": ""}, "DJANGO_ALLOWED_HOSTS must list"),
        ({"DJANGO_ADMIN_URL": "admin/"}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": ""}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": "admin"}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": "/admin"}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": "Admin/"}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": "admin//"}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": "staff-admin/"}, "DJANGO_ADMIN_URL must be"),
        ({"DJANGO_ADMIN_URL": "staff-test-path"}, "DJANGO_ADMIN_URL must be"),
        (
            {"SMS_BACKEND": "apps.notifications.sms.ConsoleSmsBackend"},
            "Development SMS backends cannot be used in production",
        ),
        (
            {"SMS_BACKEND": "apps.notifications.sms.ConsoleSmsBackend "},
            "Development SMS backends cannot be used in production",
        ),
        (
            {"SMS_BACKEND": "apps.notifications.sms.LocMemSmsBackend"},
            "Development SMS backends cannot be used in production",
        ),
        ({"SMS_BACKEND": "apps.nowhere.Backend"}, "SMS_BACKEND cannot be imported"),
        # Phase 5: no paid SMS without real Turnstile keys, a budget and live AT.
        ({"TURNSTILE_SITE_KEY": "1x00000000000000000000AA"}, "TURNSTILE_SITE_KEY must be"),
        ({"TURNSTILE_SITE_KEY": ""}, "TURNSTILE_SITE_KEY must be"),
        (
            {"TURNSTILE_SECRET_KEY": "1x0000000000000000000000000000000AA"},
            "TURNSTILE_SECRET_KEY must be",
        ),
        ({"TURNSTILE_SECRET_KEY": ""}, "TURNSTILE_SECRET_KEY must be"),
        ({"SMS_DAILY_BUDGET": "0"}, "SMS_DAILY_BUDGET must be 1 or more"),
        (
            {
                "DJANGO_ALLOW_TURNSTILE_TEST_KEYS": "true",
                "SMS_BACKEND": "apps.notifications.sms.AfricasTalkingSmsBackend",
                "AFRICASTALKING_USERNAME": "sokofresh",
                "AFRICASTALKING_API_KEY": "not-a-real-key",
                "AFRICASTALKING_SANDBOX": "false",
            },
            "DJANGO_ALLOW_TURNSTILE_TEST_KEYS is for CI only",
        ),
        (
            {
                "DJANGO_ALLOW_TURNSTILE_TEST_KEYS": "true",
                "SMS_BACKEND": "apps.accounts.tests.sms_subclass.RenamedProviderBackend",
            },
            "DJANGO_ALLOW_TURNSTILE_TEST_KEYS is for CI only",
        ),
        (
            {
                "TURNSTILE_SECRET_KEY": "1x0000000000000000000000000000000AA",
                "DJANGO_ALLOW_TURNSTILE_TEST_KEYS": "false",
            },
            "TURNSTILE_SECRET_KEY must be",
        ),
        (
            {"SMS_BACKEND": "apps.notifications.sms.AfricasTalkingSmsBackend"},
            "AFRICASTALKING_USERNAME and AFRICASTALKING_API_KEY are required",
        ),
        (
            {
                "SMS_BACKEND": "apps.notifications.sms.AfricasTalkingSmsBackend",
                "AFRICASTALKING_USERNAME": "sandbox",
                "AFRICASTALKING_API_KEY": "not-a-real-key",
                "AFRICASTALKING_SANDBOX": "false",
            },
            "Production cannot use the Africa's Talking sandbox",
        ),
        (
            {
                "SMS_BACKEND": "apps.notifications.sms.AfricasTalkingSmsBackend",
                "AFRICASTALKING_USERNAME": "sokofresh",
                "AFRICASTALKING_API_KEY": "not-a-real-key",
            },
            "Production cannot use the Africa's Talking sandbox",
        ),
        (
            {"SMS_BACKEND": " apps.notifications.sms.ConsoleSmsBackend"},
            "Development SMS backends cannot be used in production",
        ),
        ({"DJANGO_SECRET_KEY": "Django-Insecure-" + "abcdef123" * 6}, "DJANGO_SECRET_KEY must be"),
        ({"DJANGO_TRUSTED_PROXY_COUNT": "-1"}, "DJANGO_TRUSTED_PROXY_COUNT must be 0 or more"),
        ({"DJANGO_PHONE_HASH_KEY": ""}, "DJANGO_PHONE_HASH_KEY must be"),
        ({"DJANGO_PHONE_HASH_KEY": "short-key"}, "DJANGO_PHONE_HASH_KEY must be"),
        ({"DJANGO_PHONE_HASH_KEY": "b" * 60}, "DJANGO_PHONE_HASH_KEY must be"),
        (
            {
                "DJANGO_PHONE_HASH_KEY": "x" * 20
                + "prod-like-random-value-for-tests-only"
                + "y" * 20
            },
            "DJANGO_PHONE_HASH_KEY must be",
        ),
        # BSEC-7: the secret key with a space, and a dev-only value.
        (
            {
                "DJANGO_PHONE_HASH_KEY": " "
                + "x" * 20
                + "prod-like-random-value-for-tests-only"
                + "y" * 20
            },
            "DJANGO_PHONE_HASH_KEY must be",
        ),
        (
            {"DJANGO_PHONE_HASH_KEY": "dev-only-insecure-key-" + "abcdef123" * 5},
            "DJANGO_PHONE_HASH_KEY must be",
        ),
        # D-061: the storefront server key.
        ({"DJANGO_STOREFRONT_SERVER_KEY": ""}, "DJANGO_STOREFRONT_SERVER_KEY must be"),
        ({"DJANGO_STOREFRONT_SERVER_KEY": "too-short-key"}, "DJANGO_STOREFRONT_SERVER_KEY must be"),
        ({"DJANGO_STOREFRONT_SERVER_KEY": "k" * 40}, "DJANGO_STOREFRONT_SERVER_KEY must be"),
        (
            {
                "DJANGO_STOREFRONT_SERVER_KEY": "x" * 20
                + "prod-like-random-value-for-tests-only"
                + "y" * 20
            },
            "DJANGO_STOREFRONT_SERVER_KEY must be",
        ),
        # BSEC-6 / INT-4: image links must point at the public https media host.
        ({"DJANGO_MEDIA_URL": ""}, "DJANGO_MEDIA_URL must be"),
        ({"DJANGO_MEDIA_URL": "/media/"}, "DJANGO_MEDIA_URL must be"),
        ({"DJANGO_MEDIA_URL": "http://media.sokofresh.example/"}, "DJANGO_MEDIA_URL must be"),
        ({"DJANGO_MEDIA_URL": "https://media.sokofresh.example"}, "DJANGO_MEDIA_URL must be"),
        ({"DJANGO_ALLOW_DEMO_SEED": "true"}, "DJANGO_ALLOW_DEMO_SEED cannot be on"),
        ({"DJANGO_CSRF_TRUSTED_ORIGINS": ""}, "DJANGO_CSRF_TRUSTED_ORIGINS must list"),
        (
            {"DJANGO_CSRF_TRUSTED_ORIGINS": "http://www.sokofresh.example"},
            "DJANGO_CSRF_TRUSTED_ORIGINS must list",
        ),
        (
            {"DJANGO_CSRF_TRUSTED_ORIGINS": "https://www.sokofresh.example/"},
            "DJANGO_CSRF_TRUSTED_ORIGINS must list",
        ),
        (
            {"DJANGO_CSRF_TRUSTED_ORIGINS": "https://*.sokofresh.example"},
            "DJANGO_CSRF_TRUSTED_ORIGINS must list",
        ),
        (
            {"DJANGO_CSRF_TRUSTED_ORIGINS": "https://www.sokofresh.example,http://evil.example"},
            "DJANGO_CSRF_TRUSTED_ORIGINS must list",
        ),
        # BSEC-6 / ARC-9: values the first regex accepted.
        *[
            ({"DJANGO_CSRF_TRUSTED_ORIGINS": bad}, "DJANGO_CSRF_TRUSTED_ORIGINS must list")
            for bad in (
                "https://.",
                "https://-",
                "https://localhost",
                "https://www.sokofresh.example:99999",
                "https://www.sokofresh.example:443",
                "https://www.sokofresh.example:0",
                "https://WWW.sokofresh.example",
                "https://user@www.sokofresh.example",
                "https://www.sokofresh.example?x=1",
                "https://www.sokofresh.example#x",
                "https://-www.sokofresh.example",
                "https://www..sokofresh.example",
                "https://www.sokofresh.example:",  # RR-3: empty port
                "https://www.sokofresh.example:08443",  # RR-3: padded port
                "https://10.0.0.1",  # IP address, not the storefront name
                "https://1.1",
            )
        ],
        # BSEC-4: no wildcard hosts.
        ({"DJANGO_ALLOWED_HOSTS": "*"}, "DJANGO_ALLOWED_HOSTS must list exact host names"),
        (
            {"DJANGO_ALLOWED_HOSTS": "api.sokofresh.example,.sokofresh.example"},
            "DJANGO_ALLOWED_HOSTS must list exact host names",
        ),
        ({"DJANGO_ALLOWED_HOSTS": " , "}, "DJANGO_ALLOWED_HOSTS must list"),
        (
            {"DJANGO_ALLOWED_HOSTS": "*.sokofresh.example"},
            "DJANGO_ALLOWED_HOSTS must list exact host names",
        ),
        # D-031: staff codes are emailed, so production needs real SMTP over TLS.
        (
            {"DJANGO_EMAIL_BACKEND": "django.core.mail.backends.console.EmailBackend"},
            "DJANGO_EMAIL_BACKEND must be",
        ),
        (
            {"DJANGO_EMAIL_BACKEND": "django.core.mail.backends.locmem.EmailBackend"},
            "DJANGO_EMAIL_BACKEND must be",
        ),
        ({"DJANGO_EMAIL_HOST": ""}, "DJANGO_EMAIL_HOST must be set"),
        ({"DJANGO_EMAIL_USE_TLS": "false"}, "DJANGO_EMAIL_HOST must be set"),
        ({"DJANGO_EMAIL_USE_SSL": "true"}, "DJANGO_EMAIL_HOST must be set"),
        (
            {"DJANGO_DEFAULT_FROM_EMAIL": "SokoFresh <no-reply@localhost>"},
            "DJANGO_DEFAULT_FROM_EMAIL",
        ),
        ({"DJANGO_DEFAULT_FROM_EMAIL": "no-reply"}, "DJANGO_DEFAULT_FROM_EMAIL"),
        # SEC-006: the sender must be on the site's own domain.
        ({"DJANGO_DEFAULT_FROM_EMAIL": "no-reply@example.com"}, "DJANGO_DEFAULT_FROM_EMAIL"),
        ({"DJANGO_DEFAULT_FROM_EMAIL": "no-reply@127.0.0.1"}, "DJANGO_DEFAULT_FROM_EMAIL"),
        ({"DJANGO_DEFAULT_FROM_EMAIL": "no-reply@example"}, "DJANGO_DEFAULT_FROM_EMAIL"),
        (
            {"DJANGO_DEFAULT_FROM_EMAIL": "SokoFresh <a@evil-sokofresh.example>"},
            "DJANGO_DEFAULT_FROM_EMAIL",
        ),
    ],
)
def test_production_refuses_unsafe_configuration(override, message):
    result = run_manage("check", env_overrides={**PROD_ENV, **override})
    assert result.returncode != 0
    assert message in result.stderr


def test_production_requires_the_trusted_proxy_count():
    env = {k: v for k, v in PROD_ENV.items() if k != "DJANGO_TRUSTED_PROXY_COUNT"}
    result = run_manage("check", env_overrides=env)
    assert result.returncode != 0
    assert "DJANGO_TRUSTED_PROXY_COUNT" in result.stderr


def test_production_requires_the_storefront_csrf_origin():
    env = {k: v for k, v in PROD_ENV.items() if k != "DJANGO_CSRF_TRUSTED_ORIGINS"}
    result = run_manage("check", env_overrides=env)
    assert result.returncode != 0
    assert "DJANGO_CSRF_TRUSTED_ORIGINS" in result.stderr


@pytest.mark.parametrize(
    "origins",
    [
        "https://www.sokofresh.example:8443",
        " https://www.sokofresh.example , https://sokofresh.example ",
        "https://shop-1.sokofresh.co.ke",
    ],
)
def test_production_accepts_valid_storefront_origins(origins):
    result = run_manage("check", env_overrides={**PROD_ENV, "DJANGO_CSRF_TRUSTED_ORIGINS": origins})
    assert result.returncode == 0, result.stderr


def test_production_refuses_to_start_without_email_settings():
    env = {k: v for k, v in PROD_ENV.items() if not k.startswith("DJANGO_EMAIL_")}
    result = run_manage("check", env_overrides=env)
    assert result.returncode != 0
    assert "DJANGO_EMAIL_BACKEND must be" in result.stderr


def test_production_starts_with_ssl_instead_of_tls():
    env = {**PROD_ENV, "DJANGO_EMAIL_USE_TLS": "false", "DJANGO_EMAIL_USE_SSL": "true"}
    result = run_manage("check", env_overrides=env)
    assert result.returncode == 0, result.stderr


def test_the_old_password_only_admin_switch_is_gone():
    """KI-007 closed: the risk-acceptance switch no longer exists, so setting it
    neither starts production without email nor changes anything."""
    env = {k: v for k, v in PROD_ENV.items() if not k.startswith("DJANGO_EMAIL_")}
    env["DJANGO_ACCEPT_ADMIN_WITHOUT_MFA"] = "true"
    result = run_manage("check", env_overrides=env)
    assert result.returncode != 0
    assert "DJANGO_EMAIL_BACKEND must be" in result.stderr


def test_production_refuses_to_start_without_a_secret_key():
    env = {k: v for k, v in PROD_ENV.items() if k != "DJANGO_SECRET_KEY"}
    result = run_manage("check", env_overrides=env)
    assert result.returncode != 0
    assert "DJANGO_SECRET_KEY" in result.stderr


def test_production_cookies_and_https():
    script = (
        "import django; django.setup(); from django.conf import settings as s; "
        "print(s.SESSION_COOKIE_SECURE, s.CSRF_COOKIE_SECURE, s.SECURE_SSL_REDIRECT, "
        "s.SECURE_HSTS_SECONDS > 0, s.DEBUG, s.API_DOCS_ENABLED, "
        "s.SECURE_PROXY_SSL_HEADER == ('HTTP_X_FORWARDED_PROTO', 'https'), "
        "s.REST_FRAMEWORK['NUM_PROXIES'] == s.ALLAUTH_TRUSTED_PROXY_COUNT == 1)"
    )
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("DJANGO_", "SMS_", "TURNSTILE_", "AFRICASTALKING_"))
    }
    env.update(PROD_ENV)
    result = subprocess.run(  # noqa: S603
        [sys.executable, "-c", script],
        cwd=BACKEND_DIR,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.stdout.split() == [
        "True",
        "True",
        "True",
        "True",
        "False",
        "False",
        "True",
        "True",
    ], result.stderr


def test_env_file_values_win_over_development_defaults(tmp_path, monkeypatch):
    """ARCH-4: backend/.env is read before dev/test defaults are applied."""
    from config.settings._env import load_env_file

    env_file = tmp_path / ".env"
    env_file.write_text("SOKOFRESH_TEST_ONLY_VAR=from-env-file\nPATH_UNCHANGED=x\n")
    monkeypatch.delenv("SOKOFRESH_TEST_ONLY_VAR", raising=False)
    monkeypatch.setenv("PATH_UNCHANGED", "real-environment")
    load_env_file(env_file)
    assert os.environ["SOKOFRESH_TEST_ONLY_VAR"] == "from-env-file"
    assert os.environ["PATH_UNCHANGED"] == "real-environment"  # real env still wins
    monkeypatch.delenv("SOKOFRESH_TEST_ONLY_VAR")


def test_dev_and_test_settings_read_env_file_before_defaults():
    """RQA-3 / ARCH-4: the _env import comes before any os.environ.setdefault."""
    for name in ("dev.py", "test.py"):
        source = (BACKEND_DIR / "config" / "settings" / name).read_text()
        assert source.index("from . import _env") < source.index("os.environ.setdefault")
    base = (BACKEND_DIR / "config" / "settings" / "base.py").read_text()
    assert "read_env" not in base  # production never reads a .env file


def test_production_allows_turnstile_test_keys_only_with_the_ci_flag():
    """The real-stack CI job has no Cloudflare account (see real-stack-ci.yml)."""
    test_keys = {
        "TURNSTILE_SITE_KEY": "1x00000000000000000000AA",
        "TURNSTILE_SECRET_KEY": "1x0000000000000000000000000000000AA",
    }
    result = run_manage(
        "check",
        env_overrides={**PROD_ENV, **test_keys, "DJANGO_ALLOW_TURNSTILE_TEST_KEYS": "true"},
    )
    assert result.returncode == 0, result.stdout + result.stderr
    result = run_manage("check", env_overrides={**PROD_ENV, **test_keys})
    assert "TURNSTILE_SITE_KEY must be" in result.stderr


def test_production_refuses_a_renamed_sandbox_provider():
    """Adversarial note: a subclass of the Africa's Talking backend is checked too."""
    result = run_manage(
        "check",
        env_overrides={
            **PROD_ENV,
            "SMS_BACKEND": "apps.accounts.tests.sms_subclass.RenamedProviderBackend",
            "AFRICASTALKING_USERNAME": "sandbox",
            "AFRICASTALKING_API_KEY": "not-a-real-key",
        },
    )
    assert "Production cannot use the Africa's Talking sandbox" in result.stderr


# --- Stage A BE-1: CI-only simulated SMS under production settings ----------------------

CI_SMS = {
    "SMS_BACKEND": "apps.notifications.sms.CiFileSmsBackend",
    "SMS_CI_OUTBOX_FILE": "/tmp/sokofresh-ci-sms/outbox.txt",  # noqa: S108 - CI temp file
    "DJANGO_ALLOW_CI_SIMULATED_SMS": "true",
    "DJANGO_ALLOW_TURNSTILE_TEST_KEYS": "true",
    "TURNSTILE_SITE_KEY": "1x00000000000000000000AA",
    "TURNSTILE_SECRET_KEY": "1x0000000000000000000000000000000AA",
    "CI": "true",
}


def test_ci_simulated_sms_starts_on_a_ci_runner_with_test_keys():
    result = run_manage("check", env_overrides={**PROD_ENV, **CI_SMS})
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"DJANGO_ALLOW_CI_SIMULATED_SMS": "false"}, "needs DJANGO_ALLOW_CI_SIMULATED_SMS"),
        ({"CI": "false"}, "runs only on a CI runner"),
        ({"CI": ""}, "runs only on a CI runner"),
        (
            {
                "TURNSTILE_SITE_KEY": "0x4AAAAAAAnot-a-real-site-key",
                "TURNSTILE_SECRET_KEY": "0x4AAAAAAAnot-a-real-secret-key-for-tests",
                "DJANGO_ALLOW_TURNSTILE_TEST_KEYS": "false",
            },
            "cannot be used with real Turnstile keys",
        ),
        (
            {"AFRICASTALKING_USERNAME": "sokofresh", "AFRICASTALKING_API_KEY": "not-a-real-key"},
            "cannot be used with Africa's Talking credentials",
        ),
        ({"SMS_CI_OUTBOX_FILE": ""}, "needs an absolute SMS_CI_OUTBOX_FILE"),
        ({"SMS_CI_OUTBOX_FILE": "relative/outbox.txt"}, "needs an absolute SMS_CI_OUTBOX_FILE"),
    ],
)
def test_ci_simulated_sms_is_refused_outside_its_ci_setup(change, message):
    result = run_manage("check", env_overrides={**PROD_ENV, **CI_SMS, **change})
    assert result.returncode != 0
    assert message in result.stderr


@pytest.mark.parametrize(
    "backend",
    [
        "apps.notifications.sms.AfricasTalkingSmsBackend",
        "apps.notifications.sms.DisabledSmsBackend",
    ],
)
def test_ci_simulated_sms_flag_alone_is_refused(backend):
    """The CI flag next to another backend is a misconfiguration (BE-1)."""
    env = {
        **PROD_ENV,
        "SMS_BACKEND": backend,
        "AFRICASTALKING_USERNAME": "sokofresh",
        "AFRICASTALKING_API_KEY": "not-a-real-key",
        "AFRICASTALKING_SANDBOX": "false",
        "DJANGO_ALLOW_CI_SIMULATED_SMS": "true",
        "CI": "true",
    }
    result = run_manage("check", env_overrides=env)
    assert "DJANGO_ALLOW_CI_SIMULATED_SMS is for CI only" in result.stderr


@pytest.mark.parametrize("days", ["0", "-1"])
def test_production_refuses_a_guest_basket_lifetime_below_one_day(days):
    """Re-review SA-8."""
    result = run_manage(
        "check", env_overrides={**PROD_ENV, "DJANGO_GUEST_BASKET_MAX_IDLE_DAYS": days}
    )
    assert "DJANGO_GUEST_BASKET_MAX_IDLE_DAYS must be 1 or more" in result.stderr


# --- Stage B R-4 (D-077): sign-up stays off in production unless SMS really works -----------


def _prod_setting(name: str, env: dict[str, str]) -> str:
    result = run_manage(
        "shell",
        "-c",
        f"from django.conf import settings; print(settings.{name})",
        env_overrides=env,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1]


def test_production_sign_up_is_off_when_unset():
    assert _prod_setting("ACCOUNT_SIGNUP_OPEN", PROD_ENV) == "False"


@pytest.mark.parametrize("backend", ["apps.notifications.sms.DisabledSmsBackend", ""])
def test_production_refuses_sign_up_without_a_delivering_sms_backend(backend):
    env = {**PROD_ENV, "DJANGO_ACCOUNT_SIGNUP_OPEN": "true"}
    if backend:
        env["SMS_BACKEND"] = backend
    result = run_manage("check", env_overrides=env)
    assert result.returncode != 0
    assert "DJANGO_ACCOUNT_SIGNUP_OPEN needs SMS_BACKEND" in result.stderr


def test_production_allows_sign_up_with_live_africas_talking():
    env = {
        **PROD_ENV,
        "DJANGO_ACCOUNT_SIGNUP_OPEN": "true",
        "SMS_BACKEND": "apps.notifications.sms.AfricasTalkingSmsBackend",
        "AFRICASTALKING_USERNAME": "sokofresh",
        "AFRICASTALKING_API_KEY": "not-a-real-key",
        "AFRICASTALKING_SANDBOX": "false",
    }
    assert _prod_setting("ACCOUNT_SIGNUP_OPEN", env) == "True"


def test_ci_simulated_sms_allows_sign_up_in_ci():
    env = {**PROD_ENV, **CI_SMS, "DJANGO_ACCOUNT_SIGNUP_OPEN": "true"}
    assert _prod_setting("ACCOUNT_SIGNUP_OPEN", env) == "True"


# --- Maps backend in production (Phase 6, ADR-0013) ---------------------------------

_FAKE = "apps.delivery.geo.FakeGeoService"


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"GEO_BACKEND": _FAKE, "DJANGO_GOOGLE_MAPS_SERVER_KEY": ""}, "GEO_BACKEND must be"),
        (  # the flag without a CI runner
            {
                "GEO_BACKEND": _FAKE,
                "DJANGO_GOOGLE_MAPS_SERVER_KEY": "",
                "DJANGO_ALLOW_CI_FAKE_GEO": "true",
            },
            "GEO_BACKEND must be",
        ),
        (  # the fake next to a real key
            {"GEO_BACKEND": _FAKE, "DJANGO_ALLOW_CI_FAKE_GEO": "true", "CI": "true"},
            "cannot be used with a real Google key",
        ),
        ({"DJANGO_GOOGLE_MAPS_SERVER_KEY": ""}, "DJANGO_GOOGLE_MAPS_SERVER_KEY must be set"),
        (
            {"DJANGO_ALLOW_CI_FAKE_GEO": "true", "CI": "true"},
            "DJANGO_ALLOW_CI_FAKE_GEO is for CI only",
        ),
        ({"GEO_BACKEND": "apps.delivery.geo.Nope"}, "GEO_BACKEND cannot be imported"),
    ],
)
def test_production_refuses_unsafe_maps_settings(overrides, message):
    result = run_manage("check", env_overrides={**PROD_ENV, **overrides})
    assert result.returncode != 0
    assert message in result.stderr


def test_ci_may_use_the_fake_maps_backend_with_the_flag():
    env = {
        **PROD_ENV,
        "GEO_BACKEND": _FAKE,
        "DJANGO_GOOGLE_MAPS_SERVER_KEY": "",
        "DJANGO_ALLOW_CI_FAKE_GEO": "true",
        "CI": "true",
    }
    result = run_manage("check", env_overrides=env)
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize(
    ("sender", "starts"),
    [
        ("SokoFresh <no-reply@sokofresh.co.ke>", True),
        ("no-reply@api.sokofresh.co.ke", True),
        ("no-reply@co.ke", False),  # a public suffix, not the site's domain (re-review)
        ("no-reply@ke", False),
    ],
)
def test_production_sender_must_be_the_sites_own_kenyan_domain(sender, starts):
    env = {
        **PROD_ENV,
        "DJANGO_ALLOWED_HOSTS": "api.sokofresh.co.ke",
        "DJANGO_CSRF_TRUSTED_ORIGINS": "https://www.sokofresh.co.ke",
        "DJANGO_DEFAULT_FROM_EMAIL": sender,
    }
    result = run_manage("check", env_overrides=env)
    assert (result.returncode == 0) is starts, result.stderr

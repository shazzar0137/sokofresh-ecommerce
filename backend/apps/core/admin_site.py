"""Django admin site: password, then a second step, before staff get in.

Sign-in has two steps (D-031, D-081):
1. Password on the admin login page. Attempts are limited per IP address and
   per phone number (Phase 3 integration review BSEC-1). A correct password
   does **not** sign the person in; it only remembers who is waiting for their
   code (review M-1), so no other part of the site sees a signed-in staff
   session yet.
2. The code page: a six-digit authenticator code or a one-time recovery code
   (apps/staff_mfa). Only then is the user signed in, the device recorded
   (django-otp), and the admin flag set. Admin sessions then last 8 hours.

``has_permission`` needs all three: staff, the admin flag (set only by this
sign-in, re-review RSEC-1: an SMS-code session never opens the admin) and a
verified second step.
"""

import logging
import time

from allauth.core import ratelimit
from django.contrib import admin
from django.contrib.admin.apps import AdminConfig
from django.contrib.auth import get_user_model, login
from django.contrib.auth.signals import user_logged_in
from django.dispatch import receiver
from django.http import HttpRequest, HttpResponse, HttpResponseRedirect
from django.shortcuts import render
from django.urls import NoReverseMatch, path, reverse
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_protect

from apps.core.phone import InvalidPhoneNumber, normalize_kenyan_mobile

logger = logging.getLogger(__name__)

ADMIN_LOGIN_SESSION_KEY = "sokofresh_admin_password_login"
# Set after a correct password; holds the user id and the time, until the code.
ADMIN_PENDING_SESSION_KEY = "sokofresh_admin_pending_mfa"
# When the code step succeeded; admin access ends 8 hours later however
# active the session is (WS-1 implementation review, M-3 hard limit).
ADMIN_SIGNED_IN_AT_SESSION_KEY = "sokofresh_admin_signed_in_at"
PENDING_MAX_AGE_SECONDS = 5 * 60
ADMIN_SESSION_SECONDS = 8 * 60 * 60  # review M-3 (customer sessions keep 14 days)

# Rates live in ACCOUNT_RATE_LIMITS (config/settings/base.py) under these names.
# Two actions per step, so a success can clear the account's counter without
# also resetting its IP address's counter (re-review RR-11).
ADMIN_LOGIN_ACCOUNT_ACTION = "admin_login_account"
ADMIN_LOGIN_IP_ACTION = "admin_login_ip"
ADMIN_MFA_ACCOUNT_ACTION = "admin_mfa_account"
ADMIN_MFA_IP_ACTION = "admin_mfa_ip"

_MODEL_BACKEND = "django.contrib.auth.backends.ModelBackend"


def sign_in_step(view):
    """No caching and CSRF protection for the two sign-in steps."""
    from django.utils.decorators import method_decorator

    return method_decorator(csrf_protect)(method_decorator(never_cache)(view))


class SokoFreshAdminSite(admin.AdminSite):
    site_header = "SokoFresh staff"
    site_title = "SokoFresh staff"

    def has_permission(self, request: HttpRequest) -> bool:
        user = request.user
        allowed = (
            super().has_permission(request)
            and bool(request.session.get(ADMIN_LOGIN_SESSION_KEY))
            and bool(getattr(user, "is_verified", lambda: False)())
        )
        if not allowed:
            return False
        signed_in_at = request.session.get(ADMIN_SIGNED_IN_AT_SESSION_KEY)
        if not isinstance(signed_in_at, int) or time.time() - signed_in_at > ADMIN_SESSION_SECONDS:
            # Hard limit: the session's own expiry moves forward on every save.
            request.session.flush()
            return False
        return True

    def get_urls(self):
        # The code page is not wrapped in admin_view: the person is not signed
        # in yet. It needs a pending password sign-in instead.
        return [
            path("login/verify/", self.mfa_verify, name="mfa_verify"),
            *super().get_urls(),
        ]

    @sign_in_step
    def login(self, request: HttpRequest, extra_context=None) -> HttpResponse:
        """Step 1: password. Refused with 429 after too many attempts.

        - The key is the phone number in the same normalised form the login
          uses (UserManager.get_by_natural_key), so typing one number in other
          spellings (+254…, 254…, spaces) shares one counter (re-review RR-1).
        - The attempt is recorded *before* the password is tested, under
          allauth's cache lock, so a burst of parallel guesses cannot all slip
          through a check-then-record gap (RR-2).
        - The account counter is checked first, so attempts refused for one
          account do not also use up a shared address's allowance (RR-12).
        - A correct password clears only that account's counter; the IP
          counter is never cleared (RR-11).
        """
        if request.method != "POST":
            return super().login(request, extra_context)
        account = {"action": ADMIN_LOGIN_ACCOUNT_ACTION, "key": _login_key(request)}
        if not ratelimit.consume(request, **account):
            return ratelimit.respond_429(request)
        if not ratelimit.consume(request, action=ADMIN_LOGIN_IP_ACTION):
            return ratelimit.respond_429(request)
        from django.contrib.admin.forms import AdminAuthenticationForm

        form = AdminAuthenticationForm(request, data=request.POST)
        if not form.is_valid():
            # The form already holds Django's "please enter a correct …" error.
            # Rendered here, not by super().login(), so the password is checked
            # only once and Django's view can never sign anyone in.
            return self._login_page(request, form, extra_context)
        user = form.get_user()
        from apps.staff_mfa.services import has_confirmed_device

        if not has_confirmed_device(user):
            # Same answer as a wrong password, so a guesser cannot learn that a
            # password is right for an account not yet set up (review finding 3).
            logger.warning(
                "Admin sign-in refused: two-step sign-in not set up for user id %s", user.pk
            )
            from django.core.exceptions import ValidationError

            form.add_error(
                None,
                ValidationError(
                    form.error_messages["invalid_login"],
                    code="invalid_login",
                    params={"username": form.username_field.verbose_name},
                ),
            )
            return self._login_page(request, form, extra_context)
        ratelimit.clear(request, **account)
        request.session.cycle_key()
        request.session.pop(ADMIN_LOGIN_SESSION_KEY, None)
        request.session[ADMIN_PENDING_SESSION_KEY] = {"uid": user.pk, "at": int(time.time())}
        target = reverse("admin:mfa_verify", current_app=self.name)
        next_url = request.POST.get("next") or request.GET.get("next")
        if next_url and _safe_next(request, next_url):
            target = f"{target}?next={_quote(next_url)}"
        return HttpResponseRedirect(target)

    def _login_page(self, request: HttpRequest, form, extra_context=None) -> HttpResponse:
        from django.contrib.auth import REDIRECT_FIELD_NAME

        context = {
            **self.each_context(request),
            "form": form,
            "title": "Log in",
            "subtitle": None,
            "app_path": request.get_full_path(),
            "username": request.user.get_username(),
            REDIRECT_FIELD_NAME: request.POST.get(REDIRECT_FIELD_NAME)
            or request.GET.get(REDIRECT_FIELD_NAME, ""),
            **(extra_context or {}),
        }
        return render(request, self.login_template or "admin/login.html", context)

    @sign_in_step
    def mfa_verify(self, request: HttpRequest) -> HttpResponse:
        """Step 2: authenticator code or recovery code."""
        user = _pending_user(request)
        if user is None:
            return HttpResponseRedirect(reverse("admin:login", current_app=self.name))
        error = None
        if request.method == "POST":
            # One counter per account for both kinds of code, keyed on the
            # waiting user (never a form field), plus one per IP (review M-4).
            account = {"action": ADMIN_MFA_ACCOUNT_ACTION, "key": str(user.pk)}
            if not ratelimit.consume(request, **account):
                return ratelimit.respond_429(request)
            if not ratelimit.consume(request, action=ADMIN_MFA_IP_ACTION):
                return ratelimit.respond_429(request)
            from django_otp import login as otp_login

            from apps.staff_mfa.services import verify_code

            device = verify_code(user, request.POST.get("code", ""))
            if device is not None:
                request.session.pop(ADMIN_PENDING_SESSION_KEY, None)
                # login() rotates the session key; the signal below sets the
                # admin flag because this is the code page.
                login(request, user, backend=_MODEL_BACKEND)
                otp_login(request, device)
                request.session.set_expiry(ADMIN_SESSION_SECONDS)
                request.session[ADMIN_SIGNED_IN_AT_SESSION_KEY] = int(time.time())
                ratelimit.clear(request, **account)
                next_url = request.GET.get("next", "")
                if not (next_url and _safe_next(request, next_url)):
                    next_url = reverse("admin:index", current_app=self.name)
                return HttpResponseRedirect(next_url)
            error = "That code is not correct or has already been used. Try the current code."
        context = {
            **self.each_context(request),
            "title": "Enter your sign-in code",
            "error": error,
            "app_path": request.get_full_path(),
        }
        return render(request, "admin/sokofresh_mfa_verify.html", context)


def _pending_user(request: HttpRequest):
    pending = request.session.get(ADMIN_PENDING_SESSION_KEY)
    if not isinstance(pending, dict):
        return None
    if int(time.time()) - int(pending.get("at", 0)) > PENDING_MAX_AGE_SECONDS:
        request.session.pop(ADMIN_PENDING_SESSION_KEY, None)
        return None
    return (
        get_user_model()
        .objects.filter(pk=pending.get("uid"), is_active=True, is_staff=True)
        .first()
    )


def _safe_next(request: HttpRequest, url: str) -> bool:
    return url_has_allowed_host_and_scheme(
        url, allowed_hosts={request.get_host()}, require_https=request.is_secure()
    )


def _quote(url: str) -> str:
    from urllib.parse import quote

    return quote(url, safe="/")


def _login_key(request: HttpRequest) -> str:
    raw = request.POST.get("username", "")
    try:
        return normalize_kenyan_mobile(raw)
    except InvalidPhoneNumber:
        return raw.strip().lower()


class SokoFreshAdminConfig(AdminConfig):
    default_site = "apps.core.admin_site.SokoFreshAdminSite"


@receiver(user_logged_in, dispatch_uid="sokofresh_mark_admin_login")
def mark_admin_password_login(sender, request: HttpRequest | None, user, **kwargs) -> None:
    """Set the admin flag only for a sign-in finished on the admin code page.

    Any other sign-in (SMS code, a test's force_login) removes it.
    """
    if request is None or not hasattr(request, "session"):
        return
    try:
        code_page = reverse("admin:mfa_verify")
    except NoReverseMatch:
        code_page = None
    if code_page and request.path == code_page:
        request.session[ADMIN_LOGIN_SESSION_KEY] = True
    else:
        request.session.pop(ADMIN_LOGIN_SESSION_KEY, None)

"""Django admin site with two extra rules: staff must have signed in on the admin
login page in this session, with their password and a second step (D-031, D-081):
a code emailed to them, or one of their one-time recovery codes.

Why (re-review finding RSEC-1): a customer who signed in with an SMS code and is
later made staff would otherwise keep a code-only session that opens the admin;
and allauth's own password-login API would bypass any protection added to the
admin login page later (MFA in Phase 5).

The admin login page also limits password attempts (Phase 3 integration review
BSEC-1): per IP address and per phone number, using allauth's rate-limit
counters in the shared database cache. Every POST counts, including the one
that carries the emailed code, so code guesses share the same small allowance;
the counter is cleared only after a complete sign-in (password and code).
django-otp also slows down repeated wrong codes on each device.

A successful staff sign-in lasts STAFF_SESSION_SECONDS (12 hours), not the
customer session length.
"""

import time

from allauth.core import ratelimit
from django.conf import settings
from django.contrib import admin
from django.contrib.admin.apps import AdminConfig
from django.contrib.auth.signals import user_logged_in
from django.dispatch import receiver
from django.http import HttpRequest, HttpResponse
from django.urls import NoReverseMatch, reverse

from apps.core.phone import InvalidPhoneNumber, normalize_kenyan_mobile

ADMIN_LOGIN_SESSION_KEY = "sokofresh_admin_password_login"
# Unix time of the complete admin sign-in: the 12-hour limit is fixed from here,
# not renewed when the session is saved again (SEC-005).
ADMIN_SIGNED_IN_AT_SESSION_KEY = "sokofresh_admin_signed_in_at"
# Rates live in ACCOUNT_RATE_LIMITS (config/settings/base.py) under these names.
# Two actions, so a successful login can clear the account's counter without
# also resetting its IP address's counter (re-review RR-11).
ADMIN_LOGIN_ACCOUNT_ACTION = "admin_login_account"
ADMIN_LOGIN_IP_ACTION = "admin_login_ip"


class SokoFreshAdminSite(admin.AdminSite):
    site_header = "SokoFresh staff"
    site_title = "SokoFresh staff"
    login_template = "accounts/admin_login.html"

    @property
    def login_form(self):
        # Imported on use: this module loads before models are ready.
        from apps.core.admin_forms import StaffSignInForm

        return StaffSignInForm

    def has_permission(self, request: HttpRequest) -> bool:
        """Staff, signed in on this admin page, and verified by a second step
        that still exists (a reset removes the device and ends every session)."""
        user = request.user
        return (
            super().has_permission(request)
            and bool(request.session.get(ADMIN_LOGIN_SESSION_KEY))
            and callable(getattr(user, "is_verified", None))
            and user.is_verified()
            and _within_staff_session(request)
        )

    def login(self, request: HttpRequest, extra_context=None) -> HttpResponse:
        """Admin password login, refused with 429 after too many attempts.

        - The key is the phone number in the same normalised form the login
          uses (UserManager.get_by_natural_key), so typing one number in other
          spellings (+254…, 254…, spaces) shares one counter (re-review RR-1).
        - The attempt is recorded *before* the password is tested, under
          allauth's cache lock, so a burst of parallel guesses cannot all slip
          through a check-then-record gap (RR-2).
        - The account counter is checked first, so attempts refused for one
          account do not also use up a shared address's allowance (RR-12).
        - A successful sign-in clears only that account's counter, so staff
          are not held back by their own earlier typos; the IP counter is
          never cleared (RR-11).
        """
        if request.method != "POST":
            return super().login(request, extra_context)
        account = {"action": ADMIN_LOGIN_ACCOUNT_ACTION, "key": _login_key(request)}
        if not ratelimit.consume(request, **account):
            return ratelimit.respond_429(request)
        if not ratelimit.consume(request, action=ADMIN_LOGIN_IP_ACTION):
            return ratelimit.respond_429(request)
        response = super().login(request, extra_context)
        if response.status_code == 302 and request.user.is_authenticated:
            # Only a complete sign-in (password and second step) gets here: the
            # form calls login() only once the code is verified.
            ratelimit.clear(request, **account)
            request.session.set_expiry(settings.STAFF_SESSION_SECONDS)
            request.session[ADMIN_SIGNED_IN_AT_SESSION_KEY] = int(time.time())
        return response


def _within_staff_session(request: HttpRequest) -> bool:
    signed_in_at = request.session.get(ADMIN_SIGNED_IN_AT_SESSION_KEY)
    if not isinstance(signed_in_at, int):
        return False
    # -60 s: tolerate a small clock difference between app servers.
    return -60 <= time.time() - signed_in_at <= settings.STAFF_SESSION_SECONDS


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
    """Remember in the session whether this sign-in happened on the admin login page."""
    if request is None or not hasattr(request, "session"):
        return
    try:
        admin_login = reverse("admin:login")
    except NoReverseMatch:
        admin_login = None
    if admin_login and request.path == admin_login:
        request.session[ADMIN_LOGIN_SESSION_KEY] = True
    else:
        request.session.pop(ADMIN_LOGIN_SESSION_KEY, None)
        request.session.pop(ADMIN_SIGNED_IN_AT_SESSION_KEY, None)

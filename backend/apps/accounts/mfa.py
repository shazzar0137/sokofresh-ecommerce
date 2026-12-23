"""Staff two-step sign-in for Django admin (D-031, D-081, Phase 6 WS-1).

Step one is the staff password on the admin login page; step two is a six-digit
code emailed to the staff member (django-otp's EmailDevice), or one of their
one-time recovery codes when email is unavailable. Enrolment and resets are done
on the server with ``manage.py staff_mfa`` (no self-service setup page).

Removing a staff member's devices ends their admin access in every open
session: django-otp looks the verifying device up on each request, and a
session whose device no longer exists is not verified (``has_permission``).
"""

import hashlib
import logging
import secrets

from django.db import transaction
from django_otp.plugins.otp_email.models import EmailDevice

from apps.accounts.models import RecoveryCode, RecoveryCodeDevice, User
from apps.core.phone import mask_phone

logger = logging.getLogger("apps.accounts.mfa")

RECOVERY_CODE_COUNT = 10
# Letters and digits that cannot be confused when read aloud or typed
# (no 0/O, 1/I/L, 5/S, 8/B). 26 symbols are not a power of two, so codes are
# drawn with secrets.choice; 17 symbols give 17 * log2(26) ≈ 80 bits.
_ALPHABET = "ACDEFGHJKMNPQRTUVWXY234679"
_CODE_LENGTH = 17
EMAIL_DEVICE_NAME = "Email code"
RECOVERY_DEVICE_NAME = "Recovery code"


class StaffMfaError(Exception):
    """A setup or reset request that must be refused (wrong user, missing email)."""


def _format(raw: str) -> str:
    # ACDEF-GHJKM-NPQRT-UV: groups of five, easier to read and type.
    return "-".join(raw[i : i + 5] for i in range(0, len(raw), 5))


def normalize_recovery_code(code: str) -> str:
    """Upper case, without spaces or dashes, so typing style does not matter."""
    return "".join(ch for ch in code.upper() if ch.isalnum())


def recovery_code_digest(code: str) -> str:
    """SHA-256 of the normalised code, or "" for input that cannot be a code."""
    normalized = normalize_recovery_code(code)
    if len(normalized) != _CODE_LENGTH or any(ch not in _ALPHABET for ch in normalized):
        return ""
    return hashlib.sha256(normalized.encode()).hexdigest()


def _require_staff(user: User) -> None:
    if not (user.is_active and (user.is_staff or user.is_superuser)):
        raise StaffMfaError("Two-step sign-in is only for active staff accounts.")


@transaction.atomic
def new_recovery_codes(user: User) -> list[str]:
    """Replace the user's recovery codes with a new set and return them (shown once)."""
    _require_staff(user)
    # A new device (new id) every time: a session that signed in with an old
    # recovery code is verified by the old device, so it ends here too (SEC-002).
    RecoveryCodeDevice.objects.filter(user=user).delete()
    device = RecoveryCodeDevice.objects.create(user=user, name=RECOVERY_DEVICE_NAME, confirmed=True)
    codes = []
    for _ in range(RECOVERY_CODE_COUNT):
        raw = "".join(secrets.choice(_ALPHABET) for _ in range(_CODE_LENGTH))
        RecoveryCode.objects.create(device=device, digest=recovery_code_digest(raw))
        codes.append(_format(raw))
    return codes


@transaction.atomic
def enrol(user: User, email: str, actor: str) -> list[str]:
    """Set up (or move) the staff member's email code and issue new recovery codes."""
    _require_staff(user)
    email = (email or "").strip().lower()
    if not email or "@" not in email:
        raise StaffMfaError("A valid email address is needed for the sign-in codes.")
    EmailDevice.objects.filter(user=user).delete()
    EmailDevice.objects.create(user=user, name=EMAIL_DEVICE_NAME, email=email, confirmed=True)
    codes = new_recovery_codes(user)
    logger.warning("staff_mfa enrolled user=%s by=%s", mask_phone(user.phone), actor)
    return codes


@transaction.atomic
def reset(user: User, actor: str) -> None:
    """Remove every second-step device: the user is signed out of admin everywhere
    and cannot sign in again until they are set up again."""
    EmailDevice.objects.filter(user=user).delete()
    RecoveryCodeDevice.objects.filter(user=user).delete()
    logger.warning("staff_mfa reset user=%s by=%s", mask_phone(user.phone or ""), actor)


def is_enrolled(user: User) -> bool:
    return EmailDevice.objects.filter(user=user, confirmed=True).exists()

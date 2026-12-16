"""Checking a staff member's second-step code."""

import re

from django.db import transaction
from django_otp.plugins.otp_totp.models import TOTPDevice

from .models import RecoveryCodeDevice

_TOTP_CODE = re.compile(r"^\d{6}$")


def has_confirmed_device(user) -> bool:
    return TOTPDevice.objects.filter(user=user, confirmed=True).exists()


def verify_code(user, raw_code: str):
    """Return the device that accepted ``raw_code``, or None.

    Six digits are checked against the authenticator app; anything else is
    treated as a recovery code. Each device row is locked while it is checked,
    so the same code sent twice at once is accepted only once (review M-2):
    django-otp's replay guard (``last_t``) is a check-then-save.
    """
    code = "".join((raw_code or "").split())
    if not code:
        return None
    with transaction.atomic():
        if _TOTP_CODE.match(code):
            devices = TOTPDevice.objects.select_for_update().filter(user=user, confirmed=True)
        else:
            devices = RecoveryCodeDevice.objects.select_for_update().filter(
                user=user, confirmed=True
            )
        for device in devices.order_by("pk"):
            if device.verify_token(code):
                return device
    return None

"""One-time recovery codes for staff two-step sign-in.

django-otp's own static tokens are stored in plain text, so SokoFresh keeps only
a SHA-256 hash of each recovery code (design note, WS-1). A code is 16 random
characters from a 32-letter alphabet (about 80 bits), so an unsalted hash is
enough: it cannot be guessed back from the hash.
"""

import hashlib
import secrets

from django.conf import settings
from django.db import models
from django.utils import timezone
from django_otp.models import Device, ThrottlingMixin

RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I mix-ups
RECOVERY_CODE_LENGTH = 16
RECOVERY_CODE_COUNT = 10


def normalise_recovery_code(raw: str) -> str:
    """Upper case, without spaces or dashes, so 'abcd-efgh …' matches."""
    return "".join(raw.split()).replace("-", "").upper()


def hash_recovery_code(raw: str) -> str:
    return hashlib.sha256(normalise_recovery_code(raw).encode()).hexdigest()


def format_recovery_code(code: str) -> str:
    return "-".join(code[i : i + 4] for i in range(0, len(code), 4))


class RecoveryCodeDevice(ThrottlingMixin, Device):
    """A set of one-time recovery codes for one staff member."""

    def get_throttle_factor(self) -> int:
        return getattr(settings, "STAFF_MFA_RECOVERY_THROTTLE_FACTOR", 1)

    def generate_codes(self) -> list[str]:
        """Replace this device's codes with new ones and return them (shown once)."""
        codes = [
            "".join(secrets.choice(RECOVERY_ALPHABET) for _ in range(RECOVERY_CODE_LENGTH))
            for _ in range(RECOVERY_CODE_COUNT)
        ]
        self.codes.all().delete()
        RecoveryCode.objects.bulk_create(
            RecoveryCode(device=self, code_hash=hash_recovery_code(code)) for code in codes
        )
        return [format_recovery_code(code) for code in codes]

    def verify_token(self, token) -> bool:
        """True once per code. The conditional update makes a code usable once
        even when two requests send it at the same moment (review M-2)."""
        allowed, _ = self.verify_is_allowed()
        if not allowed:
            return False
        used = RecoveryCode.objects.filter(
            device=self, code_hash=hash_recovery_code(str(token)), used_at__isnull=True
        ).update(used_at=timezone.now())
        if used == 1:
            self.throttle_reset()
            return True
        self.throttle_increment()
        return False

    def unused_count(self) -> int:
        return self.codes.filter(used_at__isnull=True).count()


class RecoveryCode(models.Model):
    device = models.ForeignKey(RecoveryCodeDevice, on_delete=models.CASCADE, related_name="codes")
    code_hash = models.CharField(max_length=64)
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["device", "code_hash"], name="staff_mfa_recovery_code_unique"
            )
        ]

    def __str__(self) -> str:  # never the code itself
        return "Used recovery code" if self.used_at else "Unused recovery code"

"""The SokoFresh user model.

Created before the first migration, as Django requires for a custom user model
(proposal §7). Customers sign in with their phone number and a one-time SMS
code (ADR-0005), so the phone number is the login identifier and customers have
no usable password. Staff and admin users also have a password for Django admin.

Roles are Django groups (see roles.py): Customer, Rider, Staff, Admin.
"""

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.core.exceptions import ValidationError
from django.db import models, transaction
from django.db.models import F, Q
from django.db.models.functions import Lower, Trim
from django.utils import timezone
from django_otp.models import Device, ThrottlingMixin

from apps.core.phone import InvalidPhoneNumber, mask_phone, normalize_kenyan_mobile

# Database-level rule: phone numbers are stored only in Kenyan E.164 form.
KENYAN_E164_REGEX = r"^\+254[17][0-9]{8}$"


def _normalize_email(email: str | None) -> str | None:
    """Trimmed, lower-case email, or None when empty (one rule for every path)."""
    email = (email or "").strip()
    return BaseUserManager.normalize_email(email).lower() if email else None


class UserManager(BaseUserManager["User"]):
    use_in_migrations = True

    def get_by_natural_key(self, username: str) -> "User":
        # Lets staff type 0712 345 678 at the admin login (finding DB-6).
        try:
            username = normalize_kenyan_mobile(username)
        except InvalidPhoneNumber:
            pass
        return super().get_by_natural_key(username)

    def _create_user(self, phone: str, password: str | None, **extra_fields) -> "User":
        if not phone:
            raise ValueError("A phone number is required.")
        phone = normalize_kenyan_mobile(phone)
        email = _normalize_email(extra_fields.pop("email", None))
        user = self.model(phone=phone, email=email, **extra_fields)
        if password:
            user.set_password(password)
        else:
            # Customers sign in with one-time codes; no password can be used.
            user.set_unusable_password()
        user.full_clean(exclude=["password"])
        user.save(using=self._db)
        return user

    def create_user(self, phone: str, password: str | None = None, **extra_fields) -> "User":
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(phone, password, **extra_fields)

    def create_superuser(self, phone: str, password: str | None = None, **extra_fields) -> "User":
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        if extra_fields.get("is_staff") is not True or extra_fields.get("is_superuser") is not True:
            raise ValueError("A superuser must have is_staff=True and is_superuser=True.")
        if not password:
            raise ValueError("A superuser must have a password for Django admin.")
        return self._create_user(phone, password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    # NULL only after the account is deleted (D-055): the number is freed for its
    # next owner and a one-way hash is kept in phone_hash instead. Unique when
    # present (PostgreSQL allows many NULLs in a unique column).
    phone = models.CharField(  # noqa: DJ001
        "phone number",
        max_length=16,
        unique=True,
        null=True,
        help_text="Kenyan mobile number in international form, e.g. +254712345678.",
    )
    phone_hash = models.CharField(  # noqa: DJ001
        "phone number hash",
        max_length=64,
        null=True,
        blank=True,
        editable=False,
        help_text="Keyed one-way hash of the number, kept only after the account is deleted.",
    )
    phone_verified = models.BooleanField(
        default=False, help_text="True once the user has confirmed a code sent to this number."
    )
    # Created by a sign-in code request (Phase 5, S-1) and not yet confirmed by a
    # correct code. Cleared at the first sign-in; such accounts are deleted after
    # UNVERIFIED_ACCOUNT_MAX_AGE_HOURS (purge_unverified_accounts).
    # db_default too: a database default keeps inserts by older code working if
    # the code is rolled back before this column is removed (release audit REL-1).
    pending_first_sign_in = models.BooleanField(default=False, db_default=False, editable=False)
    # NULL (not "") when absent, so the conditional unique constraint below allows
    # many users without an email.
    email = models.EmailField("email address", blank=True, null=True)  # noqa: DJ001
    full_name = models.CharField(max_length=150, blank=True)
    is_staff = models.BooleanField(
        default=False, help_text="Can sign in to Django admin (Staff and Admin roles)."
    )
    is_active = models.BooleanField(
        default=True, help_text="Untick instead of deleting the account."
    )
    date_joined = models.DateTimeField(default=timezone.now)

    objects = UserManager()

    USERNAME_FIELD = "phone"
    REQUIRED_FIELDS: list[str] = []

    class Meta:
        verbose_name = "user"
        verbose_name_plural = "users"
        # Exact-match lookups only, and only deleted accounts have a hash (DB-6).
        indexes = [
            models.Index(
                fields=["phone_hash"],
                condition=Q(phone_hash__isnull=False),
                name="accounts_user_phone_hash_idx",
            ),
        ]
        constraints = [
            # The Kenyan-number rule applies only when a number is present (D-055).
            models.CheckConstraint(
                condition=Q(phone__isnull=True) | Q(phone__regex=KENYAN_E164_REGEX),
                name="accounts_user_phone_kenyan_e164",
            ),
            # Exactly one of phone / phone_hash: a live account has a number and no
            # hash; a deleted account has a hash and no number.
            models.CheckConstraint(
                condition=(Q(phone__isnull=False) & Q(phone_hash__isnull=True))
                | (Q(phone__isnull=True) & Q(phone_hash__isnull=False)),
                name="accounts_user_phone_or_hash",
            ),
            models.CheckConstraint(
                condition=Q(phone_hash__isnull=True) | Q(phone_hash__regex=r"^[0-9a-f]{64}$"),
                name="accounts_user_phone_hash_format",
            ),
            # An account without a number cannot sign in, and has no verified number.
            models.CheckConstraint(
                condition=Q(phone__isnull=False) | Q(is_active=False),
                name="accounts_user_cleared_phone_inactive",
            ),
            models.CheckConstraint(
                condition=Q(phone__isnull=False) | Q(phone_verified=False),
                name="accounts_user_cleared_phone_unverified",
            ),
            # Email is optional; when present it must be unique (case-insensitive).
            models.UniqueConstraint(
                Lower("email"),
                condition=Q(email__isnull=False),
                name="accounts_user_email_unique_ci",
            ),
            # Stored email is NULL or already trimmed and lower-case, so the unique
            # rule above cannot be dodged with "" or spaces (finding DB-3).
            models.CheckConstraint(
                condition=Q(email__isnull=True) | (~Q(email="") & Q(email=Lower(Trim(F("email"))))),
                name="accounts_user_email_normalised",
            ),
            # Every user has a real or deliberately unusable password hash.
            models.CheckConstraint(condition=~Q(password=""), name="accounts_user_password_set"),
        ]

    def __str__(self) -> str:
        # Masked, so lists and logs do not show full numbers.
        if self.phone is None:
            return "Deleted account"
        return self.full_name or mask_phone(self.phone)

    def clean(self) -> None:
        super().clean()
        if self.phone:
            try:
                self.phone = normalize_kenyan_mobile(self.phone)
            except InvalidPhoneNumber as exc:
                # A form error, not a crash, in Django admin (finding DB-1).
                raise ValidationError({"phone": str(exc)}, code="invalid_phone") from exc
        self.email = _normalize_email(self.email)

    def save(self, *args, **kwargs) -> None:
        # Normalise on every save, not only in forms (DRF does not call clean()).
        self.email = _normalize_email(self.email)
        super().save(*args, **kwargs)

    def get_full_name(self) -> str:
        return self.full_name

    def get_short_name(self) -> str:
        return self.full_name.split(" ")[0] if self.full_name else ""


# --- Staff two-step sign-in: recovery codes (D-031 / D-081, Phase 6 WS-1) --------
# The everyday second step is a code sent by email (django-otp's EmailDevice).
# Recovery codes let staff in when email is down. Only a SHA-256 digest of each
# code is stored: the codes have 80 random bits, so the digest cannot be reversed
# by guessing, and a database copy does not reveal usable codes. Each code works
# once (the row is deleted inside the verifying transaction).


class RecoveryCodeDevice(ThrottlingMixin, Device):
    """One per staff user: the set of their unused recovery codes."""

    def verify_token(self, token) -> bool:
        from apps.accounts.mfa import recovery_code_digest

        allowed, _ = self.verify_is_allowed()
        if not allowed:
            return False
        digest = recovery_code_digest(str(token or ""))
        with transaction.atomic():
            used = self.codes.select_for_update().filter(digest=digest).first() if digest else None
            if used is None:
                self.throttle_increment(commit=True)
                return False
            used.delete()
            self.throttle_reset(commit=True)
        return True

    def get_throttle_factor(self) -> int:
        return 1

    def throttle_increment(self, commit=True) -> None:
        # Cap the wait at 2**9 s (about 8.5 minutes) so someone with the password
        # cannot lock the owner out of their recovery codes for days (SEC-004).
        # Safe: the codes have about 80 random bits.
        super().throttle_increment(commit=False)
        self.throttling_failure_count = min(self.throttling_failure_count, 10)
        if commit:
            self.save()


class RecoveryCode(models.Model):
    device = models.ForeignKey(RecoveryCodeDevice, on_delete=models.CASCADE, related_name="codes")
    digest = models.CharField(max_length=64, unique=True)

    def __str__(self) -> str:
        return "Recovery code"  # never the digest

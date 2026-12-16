"""Set up (or reset) two-step sign-in for one staff member.

Run by the owner on the server, with the staff member present:

    uv run python manage.py enrol_staff_mfa 0712345678
    uv run python manage.py enrol_staff_mfa 0712345678 --reset   # lost phone

There is no web page for this on purpose (design note WS-1): a password alone
must never be enough to add a second step. The authenticator key and the
recovery codes are printed once, to an interactive terminal only, so they do
not end up in a hosted job's saved logs (review L-1).
"""

import io
import logging
import sys

import segno
from django.contrib.auth import get_user_model
from django.contrib.sessions.models import Session
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django_otp.plugins.otp_totp.models import TOTPDevice

from apps.core.admin_site import ADMIN_PENDING_SESSION_KEY
from apps.core.phone import InvalidPhoneNumber, normalize_kenyan_mobile
from apps.staff_mfa.models import RecoveryCodeDevice

logger = logging.getLogger(__name__)

MAX_CONFIRM_ATTEMPTS = 3


class Command(BaseCommand):
    help = (
        "Set up or reset two-step sign-in (authenticator app + recovery codes) for a staff member."
    )

    def add_arguments(self, parser):
        parser.add_argument("phone", help="The staff member's phone number, e.g. 0712345678.")
        parser.add_argument(
            "--reset",
            action="store_true",
            help="Remove the existing setup and sign the person out everywhere, then set up again.",
        )

    def handle(self, *args, phone, reset, **options):
        if not self.terminal_is_interactive():
            raise CommandError(
                "Run this in an interactive terminal: it shows a secret key and recovery "
                "codes that must not be saved in logs."
            )
        try:
            phone = normalize_kenyan_mobile(phone)
        except InvalidPhoneNumber as exc:
            raise CommandError("That is not a valid Kenyan mobile number.") from exc
        user = get_user_model().objects.filter(phone=phone).first()
        if user is None or not (user.is_active and user.is_staff):
            raise CommandError("No active staff account has that phone number.")

        existing = TOTPDevice.objects.filter(user=user, confirmed=True).exists()
        if existing and not reset:
            raise CommandError(
                "This person already has two-step sign-in. Use --reset only if they lost "
                "their phone or recovery codes."
            )
        device = TOTPDevice.objects.create(user=user, name="Authenticator app", confirmed=False)
        try:
            self.stdout.write(
                "\nScan this QR code with the staff member's authenticator app "
                "(Google Authenticator, Microsoft Authenticator, Authy …):\n"
            )
            self.stdout.write(_qr_text(device.config_url), ending="")
            self.stdout.write(f"\nCan't scan? Add it by hand with this key: {_b32_key(device)}\n")
            if not self._confirm(device):
                raise CommandError(
                    "No correct code entered. Nothing was set up; run the command again."
                )
            # Only now, with the new phone confirmed, is the old setup removed
            # (review: an aborted --reset must not lock the person out).
            with transaction.atomic():
                if reset:
                    self._reset(user, keep=device)
                device.confirmed = True
                device.save(update_fields=["confirmed"])
                RecoveryCodeDevice.objects.filter(user=user).delete()
                recovery = RecoveryCodeDevice.objects.create(
                    user=user, name="Recovery codes", confirmed=True
                )
                codes = recovery.generate_codes()
        finally:
            if not TOTPDevice.objects.filter(pk=device.pk, confirmed=True).exists():
                TOTPDevice.objects.filter(pk=device.pk).delete()

        self.stdout.write(
            "\nRecovery codes. Each works once, if the phone is lost. Write them down or "
            "print them and keep them somewhere safe. They will not be shown again:\n"
        )
        for code in codes:
            self.stdout.write(f"  {code}")
        self.stdout.write(self.style.SUCCESS("\nTwo-step sign-in is set up."))
        logger.info(
            "Staff two-step sign-in %s for user id %s", "reset" if reset else "set up", user.pk
        )

    def terminal_is_interactive(self) -> bool:
        return sys.stdin.isatty() and sys.stdout.isatty()

    def _confirm(self, device: TOTPDevice) -> bool:
        for _ in range(MAX_CONFIRM_ATTEMPTS):
            code = input("Type the 6-digit code the app shows now: ").strip()
            if device.verify_token(code):
                return True
            self.stdout.write("That code is not correct. Check the phone's time and try again.")
        return False

    def _reset(self, user, keep: TOTPDevice) -> None:
        """Remove the old authenticator and recovery codes, and sign the person
        out everywhere. Runs inside the caller's transaction, after the new
        authenticator is confirmed."""
        TOTPDevice.objects.filter(user=user).exclude(pk=keep.pk).delete()
        RecoveryCodeDevice.objects.filter(user=user).delete()
        # Signed-in sessions and sessions waiting at the code step. This
        # reads every stored session (run clearsessions first on a large
        # table); staff resets are rare.
        for session in Session.objects.all().iterator():
            data = session.get_decoded()  # {} for a damaged row
            pending = data.get(ADMIN_PENDING_SESSION_KEY) or {}
            if data.get("_auth_user_id") == str(user.pk) or (
                isinstance(pending, dict) and pending.get("uid") == user.pk
            ):
                session.delete()
        self.stdout.write("Old setup removed and the person signed out everywhere.")


def _qr_text(data: str) -> str:
    """The QR code as terminal text. Rendered into a buffer first: Django's
    OutputWrapper adds a newline to every write, which would put a blank line
    between the rows and make the code unscannable (review finding)."""
    buffer = io.StringIO()
    segno.make(data, error="m").terminal(out=buffer, compact=True)
    return buffer.getvalue()


def _b32_key(device: TOTPDevice) -> str:
    from base64 import b32encode

    key = b32encode(device.bin_key).decode()
    return " ".join(key[i : i + 4] for i in range(0, len(key), 4))

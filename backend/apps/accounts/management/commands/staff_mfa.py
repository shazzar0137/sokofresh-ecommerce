"""Set up, renew or reset a staff member's two-step sign-in (D-031, D-081).

Run on the server by the owner (shell access is the authority for this
command; it is also the break-glass route when the last superuser is locked
out). Every run names the superuser responsible with --by and is logged with
masked phone numbers. Recovery codes are printed once and never stored readably.

    manage.py staff_mfa enrol     --phone 0712345678 --email staff@example.com --by 0711111111
    manage.py staff_mfa new-codes --phone 0712345678 --by 0711111111
    manage.py staff_mfa reset     --phone 0712345678 --by 0711111111
    manage.py staff_mfa status
"""

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q

from apps.accounts import mfa
from apps.core.phone import InvalidPhoneNumber, mask_phone, normalize_kenyan_mobile


def _user(phone: str):
    try:
        normalized = normalize_kenyan_mobile(phone)
    except InvalidPhoneNumber as exc:
        raise CommandError(f"Not a valid Kenyan mobile number: {exc}") from exc
    user = get_user_model().objects.filter(phone=normalized).first()
    if user is None:
        raise CommandError("No account has that phone number.")
    return user


class Command(BaseCommand):
    help = "Set up, renew or reset staff two-step sign-in for Django admin."

    def add_arguments(self, parser) -> None:
        sub = parser.add_subparsers(dest="action", required=True)
        enrol = sub.add_parser(
            "enrol", help="Set the email for sign-in codes; print new recovery codes."
        )
        enrol.add_argument("--phone", required=True)
        enrol.add_argument("--email", required=True)
        enrol.add_argument("--by", required=True, help="Phone number of the superuser responsible.")
        codes = sub.add_parser(
            "new-codes", help="Replace the recovery codes and print the new set."
        )
        codes.add_argument("--phone", required=True)
        codes.add_argument("--by", required=True)
        reset = sub.add_parser(
            "reset", help="Remove the second step: signs the user out of admin everywhere."
        )
        reset.add_argument("--phone", required=True)
        reset.add_argument("--by", required=True)
        sub.add_parser("status", help="List staff accounts and whether two-step sign-in is set up.")

    def handle(self, *args, **options) -> None:
        action = options["action"]
        if action == "status":
            self._status()
            return
        actor = _user(options["by"])
        if not (actor.is_active and actor.is_superuser):
            raise CommandError("--by must be the phone number of an active superuser.")
        actor_label = mask_phone(actor.phone)
        user = _user(options["phone"])
        try:
            if action == "enrol":
                codes = mfa.enrol(user, options["email"], actor=actor_label)
                self.stdout.write(
                    f"Sign-in codes for {mask_phone(user.phone)} now go to {options['email']}."
                )
                self._print_codes(codes)
            elif action == "new-codes":
                if not mfa.is_enrolled(user):
                    raise CommandError(
                        "This account has no two-step sign-in yet: use 'enrol' first."
                    )
                self._print_codes(mfa.new_recovery_codes(user))
            else:
                mfa.reset(user, actor=actor_label)
                self.stdout.write(
                    f"Two-step sign-in removed for {mask_phone(user.phone)}. They are signed "
                    "out of admin and cannot sign in until you run 'enrol' again."
                )
        except mfa.StaffMfaError as exc:
            raise CommandError(str(exc)) from exc

    def _print_codes(self, codes: list[str]) -> None:
        self.stdout.write(
            "Recovery codes (each works once; give them to the staff member now, "
            "they are not shown again):"
        )
        for code in codes:
            self.stdout.write(f"  {code}")

    def _status(self) -> None:
        staff = (
            get_user_model()
            .objects.filter(Q(is_staff=True) | Q(is_superuser=True))
            .order_by("phone")
        )
        for user in staff:
            state = "set up" if mfa.is_enrolled(user) else "NOT SET UP (cannot sign in to admin)"
            active = "" if user.is_active else " [inactive]"
            self.stdout.write(f"{mask_phone(user.phone or '')}{active}: {state}")

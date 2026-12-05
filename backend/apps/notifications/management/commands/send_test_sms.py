"""Send one test SMS through the configured backend (owner's sandbox check, B-3).

    uv run python manage.py send_test_sms 0712345678

Safe by design:
- refuses unless Africa's Talking is configured in **sandbox** mode, unless
  ``--live`` is given (for the owner's own production check later);
- the message holds no code and no secret;
- prints only the masked number, the mode and the result, never the API key.
The message counts against the daily SMS budget like any other.
"""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from apps.core.phone import InvalidPhoneNumber, mask_phone, normalize_kenyan_mobile
from apps.notifications.sms import AfricasTalkingSmsBackend, SmsError, send_sms

TEST_MESSAGE = "SokoFresh test message. No action needed."


class Command(BaseCommand):
    help = "Send one test SMS through Africa's Talking (sandbox unless --live)."

    def add_arguments(self, parser) -> None:
        parser.add_argument("phone", help="Kenyan mobile number, e.g. 0712345678")
        parser.add_argument(
            "--live", action="store_true", help="Allow the live (paid) Africa's Talking API."
        )

    def handle(self, *args, phone: str, live: bool, **options) -> None:
        if not settings.SMS_BACKEND.endswith(AfricasTalkingSmsBackend.__name__):
            raise CommandError(
                "SMS_BACKEND is not apps.notifications.sms.AfricasTalkingSmsBackend; nothing sent."
            )
        if not settings.AFRICASTALKING_USERNAME or not settings.AFRICASTALKING_API_KEY:
            raise CommandError(
                "Set AFRICASTALKING_USERNAME and AFRICASTALKING_API_KEY in your environment."
            )
        sandbox = settings.AFRICASTALKING_SANDBOX
        if not sandbox and not live:
            raise CommandError(
                "AFRICASTALKING_SANDBOX is false (live, paid SMS). Add --live only if you mean it."
            )
        try:
            number = normalize_kenyan_mobile(phone)
        except InvalidPhoneNumber as exc:
            raise CommandError(str(exc)) from exc

        mode = "SANDBOX (no real SMS; see the simulator)" if sandbox else "LIVE (real, paid SMS)"
        self.stdout.write(f"Mode: {mode}")
        self.stdout.write(f"To:   {mask_phone(number)}")
        try:
            send_sms(number, TEST_MESSAGE)
        except SmsError as exc:
            raise CommandError(f"Not sent: {exc}") from exc
        self.stdout.write(self.style.SUCCESS("Accepted by Africa's Talking."))

"""The staff admin sign-in form: password, then an emailed code or a recovery code."""

from django.core.exceptions import ValidationError
from django.utils.translation import gettext_lazy as _
from django_otp import devices_for_user
from django_otp.admin import OTPAdminAuthenticationForm
from django_otp.plugins.otp_email.models import EmailDevice


class StaffSignInForm(OTPAdminAuthenticationForm):
    """Password, then a code from email (or a recovery code).

    Differences from django-otp's form, to keep sign-in simple for staff:
    - after a correct password the code is emailed straight away (no
      "Get challenge" click, no device to choose);
    - a code typed without choosing a device is checked against the email code;
      recovery codes are used by choosing "Recovery code";
    - plain-language messages; a delivery failure never shows mail-server details.
    """

    otp_error_messages = {
        **OTPAdminAuthenticationForm.otp_error_messages,
        "token_required": _("Enter your code."),
        "challenge_exception": _(
            "We could not send the code just now. Try again in a minute, or use a recovery code."
        ),
        "challenge_message": _("We have emailed you a 6-digit code. It works for 5 minutes."),
        "not_interactive": _("Type one of your recovery codes."),
        "invalid_token": _("That code is not right, or it has expired. Check it and try again."),
        "device_required": _("Choose how you want to confirm it is you."),
        "not_set_up": _(
            "Two-step sign-in is not set up for this account. Ask the owner to set it up."
        ),
    }

    def _chosen_device(self, user):
        device = super()._chosen_device(user)  # refuses another user's or unconfirmed devices
        if device is None:
            devices = EmailDevice.objects.filter(user=user, confirmed=True).order_by("pk")
            if self.cleaned_data.get("otp_token"):
                # Checking a code: lock the row, so two requests with the same code
                # cannot both pass. Sending a code does not lock, so a slow mail
                # server never holds the row (re-review note).
                devices = devices.select_for_update()
            device = devices.first()
        return device

    def _handle_challenge(self, device):
        if isinstance(device, EmailDevice):
            allowed, _details = device.generate_is_allowed()
            if not allowed:
                raise ValidationError(
                    _(
                        "We sent you a code less than a minute ago. Use that code, "
                        "or wait a minute and press Send a new code."
                    ),
                    code="challenge_cooldown",
                )
        try:
            return super()._handle_challenge(device)
        except ValidationError as error:
            if isinstance(device, EmailDevice) and error.code == "challenge_exception":
                # The email was not sent: drop the unsent code and the one-minute
                # pause, so "Send a new code" works straight away.
                EmailDevice.objects.filter(pk=device.pk).update(
                    token=None, last_generated_timestamp=None
                )
            raise

    def clean_otp(self, user) -> None:
        if user is None:
            return
        if not any(True for _ in devices_for_user(user)):
            self._update_form(user)
            raise ValidationError(self.otp_error_messages["not_set_up"], code="not_set_up")
        if not self.cleaned_data.get("otp_token") and not self.cleaned_data.get("otp_device"):
            self.cleaned_data["otp_challenge"] = "send"
        super().clean_otp(user)

"""First sign-in completes an account created by a code request (S-1)."""

from django.contrib.auth.signals import user_logged_in


def complete_first_sign_in(sender, request, user, **kwargs) -> None:
    if getattr(user, "pending_first_sign_in", False):
        # Signing in with a code proves control of the number.
        user.pending_first_sign_in = False
        user.phone_verified = True
        user.save(update_fields=["pending_first_sign_in", "phone_verified"])


def connect() -> None:
    user_logged_in.connect(complete_first_sign_in, dispatch_uid="accounts_complete_first_sign_in")

"""Merge the guest basket into the customer's basket when they sign in (D-064).

Runs on Django's ``user_logged_in`` signal, which allauth sends after a
successful sign-in (after the session key has been rotated; the session's
contents, including the guest-basket token, are kept). A failed sign-in sends
no signal, so the guest basket is untouched.
"""

import logging

from .services import merge_guest_basket

logger = logging.getLogger("apps.basket")


def merge_on_login(sender, request, user, **kwargs) -> None:
    if request is None or not hasattr(request, "session"):
        return
    notice = merge_guest_basket(request, user)
    if notice:
        logger.info("Guest basket merged at sign-in: %s", notice)

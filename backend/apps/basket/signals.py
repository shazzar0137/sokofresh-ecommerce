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
    try:
        notice = merge_guest_basket(request, user)
    except Exception:  # noqa: BLE001 - a basket problem must never block sign-in
        # The merge runs in its own transaction, so nothing half-done is kept;
        # the guest basket stays and the next basket request retries the
        # merge (BasketAPIView.initial, RR-6).
        logger.exception("Guest basket merge failed at sign-in; sign-in continues")
        return
    if notice:
        logger.info("Guest basket merged at sign-in: %s", notice)

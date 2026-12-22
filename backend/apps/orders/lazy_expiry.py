"""Lazy expiry on the shop's own requests (D-098, KI-043).

Every pay-now order expires in Phase 6 (payment arrives in Phase 7). So that
correct stock never depends on a scheduler running, overdue holds are returned
on the requests that read or change stock:

- ``before_stock_change()``: before a basket add or quantity change, and before
  the delivery quote. Always checks.
- ``before_catalogue_read()``: before product and meal-kit list/detail reads,
  the shop's busiest requests. Checks at most once every
  ``LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS`` (default 30) **per process**.

Each check is one cheap query on the partial index ``order_awaiting_hold_idx``
and writes nothing unless something is overdue. Overdue orders are then expired
by ``services.expire_overdue()``: one short transaction per order, ``skip_locked``
(an order someone else is handling is left for the next request), so a shop page
never queues behind it. Call these **outside** any transaction (requests are not
wrapped in one: ``ATOMIC_REQUESTS`` is off). A failure is logged and never breaks
the shop request. Placement keeps its own product-scoped lazy expiry.

Production still needs ``manage.py expire_unpaid_orders`` on a schedule (Phase 8
deployment requirement): it covers products nobody looks at.
"""

from __future__ import annotations

import logging
import threading
import time

from django.conf import settings
from django.utils import timezone

from . import services
from .models import Order

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_last_catalogue_check = float("-inf")  # time.monotonic() of the last catalogue check


def any_overdue() -> bool:
    """One indexed query: is any pay-now hold past its end?"""
    return Order.objects.filter(
        status=Order.Status.AWAITING_PAYMENT, reserved_until__lte=timezone.now()
    ).exists()


def before_stock_change() -> int:
    """Return every overdue hold now. Returns how many orders expired."""
    try:
        if not any_overdue():
            return 0
        return services.expire_overdue(actor=services.SYSTEM_API).expired
    except Exception:  # noqa: BLE001 - never break the shop request; logged with traceback
        logger.exception("Lazy expiry failed")
        return 0


def before_catalogue_read() -> int:
    """Like ``before_stock_change`` but at most once per interval per process."""
    global _last_catalogue_check
    interval = getattr(settings, "LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS", 30)
    now = time.monotonic()
    with _lock:
        if now - _last_catalogue_check < interval:
            return 0
        _last_catalogue_check = now
    return before_stock_change()


def reset_catalogue_interval() -> None:
    """Tests only: forget the last catalogue check."""
    global _last_catalogue_check
    with _lock:
        _last_catalogue_check = float("-inf")

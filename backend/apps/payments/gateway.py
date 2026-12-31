"""PaymentGateway: how a customer pays and what happens when a code arrives.

ADR-0012: at launch customers pay with M-Pesa **Pochi la Biashara** and staff
check every code against the business statement. No gateway marks a payment
paid by itself; that is always a staff decision (P7-6, D-107).

- ``ManualPochiGateway`` (production): shows the store's Pochi number while a
  pay-now order's hold runs; a code just waits for staff.
- ``TestGateway`` (tests and development only): the same, plus a record of the
  codes it was told about. Production refuses it at start-up (``prod.py``).

Phase 7 B5 adds a Daraja *sandbox* gateway behind the same interface; it will
also never mark a real order paid (plan §7).
"""

from __future__ import annotations

from django.conf import settings
from django.utils import timezone
from django.utils.module_loading import import_string


class PaymentGateway:
    """Interface. ``test_only`` gateways are refused in production."""

    name = "base"
    test_only = True

    def instructions(self, order, store) -> dict | None:  # pragma: no cover - interface
        raise NotImplementedError

    def code_recorded(self, payment) -> None:  # pragma: no cover - interface
        raise NotImplementedError


class ManualPochiGateway(PaymentGateway):
    name = "manual_pochi"
    test_only = False

    def instructions(self, order, store) -> dict | None:
        """Contract v0.5.0 ``payment_instructions``: only while a pay-now order is
        awaiting payment before ``reserved_until``, and only with a Pochi number set
        (never a placeholder number)."""
        if (
            order.payment_timing != order.PaymentTiming.PAY_NOW
            or order.status != order.Status.AWAITING_PAYMENT
            or order.reserved_until is None
            or timezone.now() >= order.reserved_until
            or not store.pochi_number
        ):
            return None
        return {
            "method": "pochi_la_biashara",
            "pochi_number": store.pochi_number,
            "pochi_name": store.pochi_name,
        }

    def code_recorded(self, payment) -> None:
        """Nothing to call: staff check the statement in admin."""


class TestGateway(ManualPochiGateway):
    """Development and tests only: remembers the codes it was told about."""

    __test__ = False  # not a pytest test class
    name = "test"
    test_only = True
    recorded: list[str] = []

    def code_recorded(self, payment) -> None:
        TestGateway.recorded.append(payment.mpesa_code)


def get_gateway() -> PaymentGateway:
    return import_string(settings.PAYMENT_GATEWAY)()

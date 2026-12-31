"""Test helpers for payments (direct ORM, no services). Codes are made up."""

import itertools
from datetime import timedelta

from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.orders.models import Order
from apps.orders.tests.factories import make_order
from apps.payments.models import Payment

_codes = itertools.count(1)


def fake_code() -> str:
    """A made-up 10-character code (TST + 7 digits): never a real M-Pesa code."""
    return f"TST{next(_codes):07d}"


def pay_now_order(customer=None, **overrides) -> Order:
    values = {
        "payment_timing": Order.PaymentTiming.PAY_NOW,
        "status": Order.Status.AWAITING_PAYMENT,
        "reserved_until": timezone.now() + timedelta(minutes=30),
    }
    values.update(overrides)
    return make_order(customer or UserFactory(), **values)


def make_payment(order: Order, **overrides) -> Payment:
    values = {
        "order": order,
        "mpesa_code": fake_code(),
        "status": Payment.Status.AWAITING_VERIFICATION,
        "amount_expected_kes": order.total_kes,
        "submitted_by": order.customer,
        "source": Payment.Source.CUSTOMER,
    }
    values.update(overrides)
    return Payment.objects.create(**values)

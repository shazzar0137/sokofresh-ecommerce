"""B1 M1: the payment gateway (ADR-0012) and the store's Pochi details."""

from datetime import timedelta

import pytest
from django.core.exceptions import ValidationError
from django.db import DataError, IntegrityError, transaction
from django.test import override_settings
from django.utils import timezone

from apps.payments.gateway import ManualPochiGateway, TestGateway, get_gateway
from apps.store.models import StoreSettings
from tests.integration.test_settings import PROD_ENV, run_manage

from .factories import pay_now_order

pytestmark = pytest.mark.django_db

DEMO_NUMBER = "0799000001"  # the project's made-up test range, never a real line


def _set_pochi(number=DEMO_NUMBER, name="SokoFresh Demo"):
    store = StoreSettings.current()
    store.pochi_number, store.pochi_name = number, name
    store.save()
    return store


def test_the_default_gateway_is_manual_pochi_checked_by_staff():
    gateway = get_gateway()
    assert isinstance(gateway, ManualPochiGateway)
    assert gateway.test_only is False


def test_no_instructions_without_a_pochi_number():
    """Contract v0.5.0: never a placeholder or dialable demo number."""
    assert get_gateway().instructions(pay_now_order(), StoreSettings.current()) is None


def test_instructions_while_the_hold_runs_and_only_then():
    store = _set_pochi()
    order = pay_now_order()
    assert get_gateway().instructions(order, store) == {
        "method": "pochi_la_biashara",
        "pochi_number": DEMO_NUMBER,
        "pochi_name": "SokoFresh Demo",
    }
    order.reserved_until = timezone.now() - timedelta(seconds=1)
    assert get_gateway().instructions(order, store) is None


@pytest.mark.parametrize("number", ["0799 000 001", "+254799000001", "079900000", "0299000001"])
def test_the_pochi_number_must_be_a_10_digit_local_number(number):
    store = StoreSettings.current()
    store.pochi_number = number
    with pytest.raises(ValidationError):
        store.full_clean()
    with pytest.raises((IntegrityError, DataError)), transaction.atomic():
        StoreSettings.objects.filter(pk=store.pk).update(pochi_number=number)


def test_a_name_is_needed_with_a_number():
    store = StoreSettings.current()
    with pytest.raises(IntegrityError), transaction.atomic():
        StoreSettings.objects.filter(pk=store.pk).update(pochi_number=DEMO_NUMBER, pochi_name="")


def test_changing_the_number_or_the_name_records_when_it_changed():
    store = _set_pochi()
    first = store.pochi_changed_at
    assert first is not None
    store.save()
    assert store.pochi_changed_at == first  # saving without a change is not a change
    store.pochi_name = "SokoFresh"
    store.save()
    assert store.pochi_changed_at > first  # customers check the name too (SEC-B1-07)
    renamed = store.pochi_changed_at
    _set_pochi(number="0799000002")
    assert StoreSettings.current().pochi_changed_at > renamed


@override_settings(PAYMENT_GATEWAY="apps.payments.gateway.TestGateway")
def test_the_test_gateway_records_codes_and_never_decides():
    gateway = get_gateway()
    assert isinstance(gateway, TestGateway) and gateway.test_only
    _set_pochi()
    assert gateway.instructions(pay_now_order(), StoreSettings.current())["method"] == (
        "pochi_la_biashara"
    )


def test_production_refuses_the_test_gateway():
    result = run_manage(
        "check",
        env_overrides={**PROD_ENV, "DJANGO_PAYMENT_GATEWAY": "apps.payments.gateway.TestGateway"},
    )
    assert result.returncode != 0
    assert "PAYMENT_GATEWAY" in result.stderr


def test_production_refuses_a_gateway_that_cannot_be_imported():
    result = run_manage(
        "check", env_overrides={**PROD_ENV, "DJANGO_PAYMENT_GATEWAY": "apps.payments.gateway.Nope"}
    )
    assert result.returncode != 0
    assert "PAYMENT_GATEWAY cannot be imported" in result.stderr


def test_production_accepts_the_manual_gateway():
    result = run_manage("check", env_overrides=PROD_ENV)
    assert result.returncode == 0, result.stderr

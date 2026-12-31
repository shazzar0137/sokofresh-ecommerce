"""Contract v0.5.0 (Phase 7 K1, agreed D-105) and v0.5.1 (B1: built, the 501 removed).

The payment endpoint exists, is guarded like every checkout write (sign-in,
CSRF), and answers 501 ``not_implemented``; orders carry the agreed payment
fields with the values the server can truthfully give before payment records
exist (docs/PHASE_7_PLAN.md §3, §9 contract gate)."""

import uuid
from datetime import timedelta
from pathlib import Path

import pytest
import yaml
from django.conf import settings as django_settings
from django.test import Client
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.orders.models import Order
from apps.orders.serializers import OrderSerializer
from apps.orders.tests.factories import make_order

pytestmark = pytest.mark.django_db

PAYMENTS = "/api/v1/orders/SF-7K3M9QX2/payments"
PAYMENT_CODES = {
    "payment_not_expected",
    "order_already_paid",
    "payment_pending",
    "payment_attempts_exhausted",
    "mpesa_code_used",
}


def _contract() -> dict:
    path = Path(django_settings.BASE_DIR).parent / "shared/contracts/openapi.yaml"
    return yaml.safe_load(path.read_text())


def _post(client: Client, path: str = PAYMENTS, **extra):
    return client.post(path, {"mpesa_code": "TEST1234AB"}, content_type="application/json", **extra)


def test_payment_submission_needs_sign_in():
    response = _post(Client())
    assert response.status_code == 401
    assert response.json()["code"] == "not_authenticated"


def test_payment_submission_needs_csrf():
    client = Client(enforce_csrf_checks=True)
    client.force_login(UserFactory())
    response = _post(client, HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()))
    assert response.status_code == 403
    assert response.json()["code"] == "csrf_failed"


def test_payment_submission_is_built_and_never_cached(client):
    """v0.5.1: B1 built it; an unknown reference is the customer's 404, never 501."""
    client.force_login(UserFactory())
    response = _post(client, HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()))
    assert response.status_code == 404
    assert response["Cache-Control"] == "private, no-store"


def test_contract_documents_the_payment_endpoint_with_every_agreed_answer():
    contract = _contract()
    assert contract["info"]["version"] == "0.5.1"
    operation = contract["paths"]["/api/v1/orders/{reference}/payments"]["post"]
    assert operation["operationId"] == "orders_payments_create"
    assert {"200", "201", "400", "401", "403", "404", "409", "422", "429"} <= set(
        operation["responses"]
    )
    assert "501" not in operation["responses"]  # v0.5.1: built
    headers = [p for p in operation["parameters"] if p["in"] == "header"]
    assert [(h["name"], h["required"]) for h in headers] == [("Idempotency-Key", True)]
    conflicts = operation["responses"]["409"]["content"]["application/problem+json"]
    assert set(conflicts["examples"]) == PAYMENT_CODES
    # Made-up example code only (no real M-Pesa codes in the repository).
    request = operation["requestBody"]["content"]["application/json"]
    assert [e["value"]["mpesa_code"] for e in request["examples"].values()] == ["TEST1234AB"]


def test_contract_adds_the_payment_codes_statuses_and_fields():
    schemas = _contract()["components"]["schemas"]
    codes = set(schemas["ProblemDetail"]["properties"]["code"]["enum"])
    assert PAYMENT_CODES <= codes and "not_implemented" in codes
    assert "awaiting_verification" in schemas["OrderStatusEnum"]["enum"]
    assert schemas["PaymentStatusEnum"]["enum"] == [
        "awaiting_verification",
        "paid",
        "rejected",
        "late",
        "refund_due",
        "refunded",
    ]
    order = schemas["Order"]
    assert {"payments", "payment_status", "payment_attempts_left", "payment_instructions"} <= set(
        order["required"]
    )
    # Review M-3: no amount on a code or the instructions (the order has totals.total_kes,
    # and a refund amount is never shown).
    assert "amount_kes" not in schemas["OrderPayment"]["properties"]
    assert set(schemas["PaymentInstructions"]["properties"]) == {
        "method",
        "pochi_number",
        "pochi_name",
    }
    assert schemas["PaymentInstructions"]["properties"]["pochi_name"]["maxLength"] == 60
    # Review M-5: a stable enum name, not a generic MethodEnum a later clash would rename.
    assert schemas["PaymentMethodEnum"]["enum"] == ["pochi_la_biashara"]
    assert "MethodEnum" not in schemas
    assert "payment_status" in schemas["OrderSummary"]["required"]
    # O-14: the not-merged notice gives quantities.
    assert "quantity" in schemas["NotMergedItem"]["required"]
    # The Pochi number is never public: only on a pay-now order's instructions.
    assert "pochi_number" not in str(schemas["StoreSettings"])


@pytest.mark.parametrize(
    ("timing", "attempts"),
    [(Order.PaymentTiming.PAY_NOW, 3), (Order.PaymentTiming.PAY_ON_DELIVERY, None)],
)
def test_orders_carry_the_v050_payment_fields_before_payments_exist(client, timing, attempts):
    """Before B1 there is no payment record and Pay now is off (P7-2): no payment,
    all three codes left on a pay-now order, and no instructions to pay."""
    customer = UserFactory()
    extra = {}
    if timing == Order.PaymentTiming.PAY_NOW:
        extra = {
            "status": Order.Status.AWAITING_PAYMENT,
            "reserved_until": timezone.now() + timedelta(minutes=30),
        }
    order = make_order(customer, payment_timing=timing, **extra)
    client.force_login(customer)
    detail = client.get(f"/api/v1/orders/{order.reference}").json()
    assert detail["payments"] == []
    assert detail["payment_status"] is None
    assert detail["payment_attempts_left"] == attempts
    assert detail["payment_instructions"] is None
    OrderSerializer(data=detail).is_valid(raise_exception=True)
    (summary,) = client.get("/api/v1/orders").json()["results"]
    assert summary["payment_status"] is None


def test_contract_text_carries_the_coordinator_gate_rules():
    """Gate on 166041e: every 409 refusal is listed for staff; the refusal texts
    fit refunded and cancelled orders; the late-code and instruction rules."""
    operation = _contract()["paths"]["/api/v1/orders/{reference}/payments"]["post"]
    conflicts = operation["responses"]["409"]
    assert "Every 409 refusal is listed for staff" in conflicts["description"]
    assert "only a `late` code still being checked counts" in conflicts["description"]
    examples = conflicts["content"]["application/problem+json"]["examples"]
    assert "rider" not in examples["payment_not_expected"]["value"]["detail"]
    assert "already found a payment" in examples["order_already_paid"]["value"]["detail"]
    assert "records nothing" not in operation["description"]
    assert "owner decision D-107" in operation["description"]
    order = _contract()["components"]["schemas"]["Order"]["properties"]
    assert "never a placeholder" in order["payment_instructions"]["description"]
    assert "keeps its value after the order ends" in order["payment_attempts_left"]["description"]

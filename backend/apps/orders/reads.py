"""What a customer sees of an order (contract v0.5.0 Order / OrderSummary).

Snapshots only: lines, address and slot as placed. The history shows status and
time; staff notes, actors and reasons are never shown to customers. Payments
show each code's status and times only: never who checked it, the amount
received, the payer's number or reasons (contract v0.5.0).
"""

from __future__ import annotations

from django.db.models import Prefetch, Sum
from django.http import Http404
from django.utils import timezone

from apps.payments.models import Payment

from .models import MAX_PAYMENT_CODES, Order, OrderStatusEvent

_PAYMENTS_NEWEST_FIRST = Payment.objects.order_by("-submitted_at", "-id")


def orders_for(customer):
    """The customer's orders, with what the Order shape needs loaded."""
    return (
        Order.objects.filter(customer=customer)
        .select_related("zone")
        .prefetch_related(
            "lines",
            Prefetch("events", queryset=OrderStatusEvent.objects.order_by("id")),
            Prefetch("payments", queryset=_PAYMENTS_NEWEST_FIRST),
        )
    )


def normalise_reference(raw: str) -> str:
    """Contract C-9: letter case and surrounding spaces do not matter."""
    return raw.strip().upper()


def customer_order(customer, raw_reference: str) -> Order:
    """The customer's order, or 404 for any other reference (A-7): another
    customer's real reference looks exactly like one that does not exist."""
    if "\x00" in raw_reference:  # PostgreSQL text cannot hold it: no such order
        raise Http404
    order = orders_for(customer).filter(reference=normalise_reference(raw_reference)).first()
    if order is None:
        raise Http404
    return order


def summaries_for(customer):
    """Newest first; item_count = sum of line quantities."""
    return (
        Order.objects.filter(customer=customer)
        .annotate(item_count=Sum("lines__quantity"))
        .prefetch_related(Prefetch("payments", queryset=Payment.objects.only("order_id", "status")))
        .order_by("-placed_at", "-id")
    )


def summary_data(order: Order) -> dict:
    return {
        "reference": order.reference,
        "status": order.status,
        "payment_timing": order.payment_timing,
        "reserved_until": (
            timezone.localtime(order.reserved_until) if order.reserved_until else None
        ),
        "placed_at": timezone.localtime(order.placed_at),
        "item_count": order.item_count or 0,
        "total_kes": order.total_kes,
        "payment_status": payment_status(p.status for p in order.payments.all()),
    }


def payment_status(statuses) -> str | None:
    """Contract v0.5.0: the order-level status, the first of the precedence list
    that any code has, so a refund due is never hidden behind a later code."""
    from .serializers import PAYMENT_STATUS_PRECEDENCE

    present = set(statuses)
    return next((s for s in PAYMENT_STATUS_PRECEDENCE if s in present), None)


def _payment_fields(order: Order) -> dict:
    """Contract v0.5.0 payment fields (built in Phase 7 B1)."""
    from apps.payments.gateway import get_gateway
    from apps.store.models import StoreSettings

    payments = list(order.payments.all())  # newest first (prefetched)
    pay_now = order.payment_timing == Order.PaymentTiming.PAY_NOW
    rejected = sum(1 for p in payments if p.status == Payment.Status.REJECTED and not p.late)
    return {
        "payment_status": payment_status(p.status for p in payments),
        "payments": [
            {
                "mpesa_code": p.mpesa_code,
                "status": p.status,
                "submitted_at": timezone.localtime(p.submitted_at),
                "decided_at": timezone.localtime(p.decided_at) if p.decided_at else None,
            }
            for p in payments
        ],
        # P7-3: kept after the order ends (0 on a cancelled order = third rejection).
        "payment_attempts_left": max(MAX_PAYMENT_CODES - rejected, 0) if pay_now else None,
        "payment_instructions": (
            get_gateway().instructions(order, StoreSettings.current()) if pay_now else None
        ),
    }


def order_data(order: Order) -> dict:
    zone = order.zone
    slot = None
    if order.slot_starts_at is not None:
        starts = timezone.localtime(order.slot_starts_at)
        slot = {
            "date": starts.date(),
            "starts_at": starts,
            "ends_at": timezone.localtime(order.slot_ends_at),
        }
    return {
        "reference": order.reference,
        "status": order.status,
        "payment_timing": order.payment_timing,
        "reserved_until": (
            timezone.localtime(order.reserved_until) if order.reserved_until else None
        ),
        "placed_at": timezone.localtime(order.placed_at),
        "address": {
            "label": order.address_label,
            "address_text": order.address_text,
            "landmark": order.address_landmark,
            "latitude": order.latitude,
            "longitude": order.longitude,
        },
        "delivery": {
            "zone": {
                "slug": zone.slug,
                "name": zone.name,
                "county": zone.county,
                "mode": zone.mode,
            },
            "mode": order.delivery_mode,
            "slot": slot,
            "eta_min_minutes": order.eta_min_minutes,
            "eta_max_minutes": order.eta_max_minutes,
        },
        "lines": [
            {
                "kind": line.kind,
                "slug": line.slug,
                "name_en": line.name_en,
                "name_sw": line.name_sw or None,
                "unit_price_kes": line.unit_price_kes,
                "quantity": line.quantity,
                "line_total_kes": line.line_total_kes,
                "parts": line.parts,
            }
            for line in order.lines.all()
        ],
        "totals": {
            "subtotal_kes": order.subtotal_kes,
            "kit_savings_kes": order.kit_savings_kes,
            "delivery_fee_kes": order.delivery_fee_kes,
            "total_kes": order.total_kes,
        },
        "history": [
            {"status": event.to_status, "changed_at": timezone.localtime(event.changed_at)}
            for event in order.events.all()  # prefetched by id (orders_for)
        ],
        **_payment_fields(order),
    }

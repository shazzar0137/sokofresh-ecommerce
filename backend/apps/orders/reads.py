"""What a customer sees of an order (contract v0.4.0 Order / OrderSummary).

Snapshots only: lines, address and slot as placed. The history shows status and
time; staff notes, actors and reasons are never shown to customers.
"""

from __future__ import annotations

from django.db.models import Prefetch, Sum
from django.http import Http404
from django.utils import timezone

from .models import MAX_PAYMENT_CODES, Order, OrderStatusEvent


def orders_for(customer):
    """The customer's orders, with what the Order shape needs loaded."""
    return (
        Order.objects.filter(customer=customer)
        .select_related("zone")
        .prefetch_related(
            "lines", Prefetch("events", queryset=OrderStatusEvent.objects.order_by("id"))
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
        # Contract v0.5.0: no payment records exist until Phase 7 B1 builds them.
        "payment_status": None,
    }


def _payment_fields(order: Order) -> dict:
    """Contract v0.5.0 payment fields. Until Phase 7 B1 builds payment records
    there is no payment, every pay-now order still has all its codes, and no
    instructions are shown (Pay now is switched off meanwhile, P7-2)."""
    return {
        "payment_status": None,
        "payments": [],
        "payment_attempts_left": (
            MAX_PAYMENT_CODES if order.payment_timing == Order.PaymentTiming.PAY_NOW else None
        ),
        "payment_instructions": None,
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

"""Test helpers for orders, addresses and slots (direct ORM, no services)."""

import uuid
from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import Address, DeliverySlot, DeliveryZone
from apps.orders.models import Order


def make_address(customer, zone=None, **overrides) -> Address:
    zone = zone or DeliveryZoneFactory(county="nairobi")
    values = {
        "customer": customer,
        "label": "Home",
        "address_text": "Argwings Kodhek Road, Kilimani",
        "latitude": Decimal("-1.292100"),
        "longitude": Decimal("36.787600"),
        "zone": zone,
        "county": zone.county,
    }
    values.update(overrides)
    return Address.objects.create(**values)


def make_slot(zone=None, *, starts_in=timedelta(days=1), capacity=5, **overrides) -> DeliverySlot:
    zone = zone or DeliveryZoneFactory(mode=DeliveryZone.Mode.SLOTS)
    starts_at = timezone.now().replace(microsecond=0) + starts_in
    values = {
        "zone": zone,
        "starts_at": starts_at,
        "ends_at": starts_at + timedelta(hours=2),
        "cutoff_at": starts_at - timedelta(hours=2),
        "capacity": capacity,
    }
    values.update(overrides)
    return DeliverySlot.objects.create(**values)


def make_order(customer, **overrides) -> Order:
    """A minimal fast-zone, pay-on-delivery order (valid against every CHECK)."""
    zone = overrides.pop("zone", None) or DeliveryZoneFactory(mode=DeliveryZone.Mode.FAST)
    values = {
        "customer": customer,
        "status": Order.Status.CONFIRMED,
        "payment_timing": Order.PaymentTiming.PAY_ON_DELIVERY,
        "reserved_until": None,
        "address_text": "Argwings Kodhek Road, Kilimani",
        "latitude": Decimal("-1.292100"),
        "longitude": Decimal("36.787600"),
        "zone": zone,
        "delivery_mode": Order.Mode.FAST,
        "subtotal_kes": 1000,
        "delivery_fee_kes": 150,
        "total_kes": 1150,
        "idempotency_key": uuid.uuid4(),
        "request_hash": "0" * 64,
    }
    values.update(overrides)
    return Order.objects.create(**values)

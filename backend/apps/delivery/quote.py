"""Delivery quote and slots (contract v0.4.0 C-5, C-6; plan §5.1 step 6, A-4).

The zone decides mode and fee. Fast zones get an arrival estimate: the zone's
own estimate, raised to Google Routes' driving time from the dispatch point when
that is longer (Routes unavailable → the zone's estimate, never an error).
Slot zones list the next 7 days' slots with only ``is_available``: a slot is
available while it is active, before its cut-off and below capacity, where
capacity counts **active** orders: not cancelled or expired, and not an unpaid
pay-now order whose hold has already ended (plan §5.2: overdue orders do not
use a place even before they are expired). Placement checks capacity again
under the slot lock.
"""

from __future__ import annotations

import logging
from datetime import timedelta

from django.db.models import Count, Q
from django.utils import timezone

from apps.basket import services as basket_services
from apps.basket.models import Basket
from apps.store.models import StoreSettings

from .geo import GeoUnavailable, get_geo_service
from .models import Address, DeliverySlot, DeliveryZone
from .services import CheckoutError, ensure_pin_still_fits, field_error

logger = logging.getLogger(__name__)

SLOT_DAYS = 7


def active_orders_q(now, prefix: str = "orders__") -> Q:
    """Orders that hold a slot place at ``now``. One predicate for the quote's
    count (``prefix="orders__"``, from DeliverySlot) and for placement's count
    under the slot lock (``prefix=""``, from Order), so the two never drift."""
    return ~Q(**{f"{prefix}status__in": ["cancelled", "expired"]}) & ~Q(
        **{f"{prefix}status": "awaiting_payment", f"{prefix}reserved_until__lte": now}
    )


def slots_for(zone: DeliveryZone, now=None) -> list[dict]:
    """The next 7 days' slots of a zone, oldest first, with is_available."""
    if zone.mode != DeliveryZone.Mode.SLOTS:
        return []
    now = now or timezone.now()
    slots = (
        DeliverySlot.objects.filter(
            zone=zone,
            is_active=True,
            starts_at__gte=now,
            starts_at__lt=now + timedelta(days=SLOT_DAYS),
        )
        .annotate(taken=Count("orders", filter=active_orders_q(now)))
        .order_by("starts_at", "id")
    )
    return [
        {
            "id": slot.public_id,
            "date": timezone.localtime(slot.starts_at).date(),
            "starts_at": timezone.localtime(slot.starts_at),
            "ends_at": timezone.localtime(slot.ends_at),
            "cutoff_at": timezone.localtime(slot.cutoff_at),
            "is_available": slot.cutoff_at > now and slot.taken < slot.capacity,
        }
        for slot in slots
    ]


def fast_eta(zone: DeliveryZone, address: Address) -> tuple[int | None, int | None]:
    low, high = zone.eta_min_minutes, zone.eta_max_minutes
    store = StoreSettings.current()
    if store.dispatch_latitude is None or store.dispatch_longitude is None:
        return low, high
    try:
        drive = get_geo_service().eta_minutes(
            (store.dispatch_latitude, store.dispatch_longitude),
            (address.latitude, address.longitude),
        )
    except GeoUnavailable:
        return low, high
    low = max(low or 0, drive)
    high = max(high or 0, low)
    return low, high


def quote(customer, address_id) -> dict:
    address = (
        Address.objects.select_related("zone")
        .filter(customer=customer, public_id=address_id)
        .first()
    )
    if address is None:
        raise field_error("address", "Choose one of your saved addresses.")
    zone = address.zone
    basket = Basket.objects.filter(user=customer).first()
    view = basket_services.build_view(basket)
    totals = basket_services.requested_totals(view)
    if totals.line_count == 0:
        raise CheckoutError(400, "basket_empty", "Your basket is empty.")
    ensure_pin_still_fits(address, zone)  # CD-10 (D-099): the same check as placement
    if not zone.is_active:
        raise CheckoutError(409, "zone_unavailable", "We don't deliver to this area at the moment.")
    fee, threshold = basket_services.delivery_fee(zone, totals.subtotal_kes)
    eta_min = eta_max = None
    if zone.mode == DeliveryZone.Mode.FAST:
        eta_min, eta_max = fast_eta(zone, address)
    return {
        "zone": {"slug": zone.slug, "name": zone.name, "county": zone.county, "mode": zone.mode},
        "mode": zone.mode,
        "basket_subtotal_kes": totals.subtotal_kes,
        "has_stock_problems": totals.has_stock_problems,
        "base_fee_kes": zone.fee_kes,
        "free_delivery_threshold_kes": threshold,
        "delivery_fee_kes": fee,
        "total_kes": totals.subtotal_kes + fee,
        "eta_min_minutes": eta_min,
        "eta_max_minutes": eta_max,
        "slots": slots_for(zone),
    }


def zone_for_slots(slug: str | None) -> DeliveryZone:
    if slug and "\x00" not in slug:  # PostgreSQL text cannot hold a NUL character
        zone = DeliveryZone.objects.filter(slug=slug, is_active=True).first()
    else:
        zone = None
    if zone is None:
        raise field_error("zone", "Choose one of our active delivery areas.")
    return zone

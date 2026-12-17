"""Saved addresses: the server-side pin check (A-4) and owner-only changes.

Order of work for a save: validate the body; resolve the zone (unknown → field
error, inactive → 409); ask GeoService for the pin's country and county
(**outside** any database transaction, it is a network call); check the county
against the zone and, for a fast zone, the straight-line distance from the
dispatch point; then, in a short transaction with the customer row locked,
check the 20-address limit and write. Only our zone's county is stored.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from django.contrib.auth import get_user_model
from django.db import transaction

from apps.store.models import StoreSettings

from .geo import GeoUnavailable, distance_km, get_geo_service
from .models import MAX_ADDRESSES_PER_CUSTOMER, Address, DeliveryZone

logger = logging.getLogger(__name__)

PIN_FIELDS = ("latitude", "longitude", "zone")
COUNTY_NAMES = dict(DeliveryZone.County.choices)


@dataclass
class CheckoutError(Exception):
    """An expected refusal, answered as an RFC 9457 problem by the view."""

    status: int
    code: str
    message: str
    extensions: dict[str, Any] = field(default_factory=dict)
    field_errors: dict[str, list[str]] | None = None


def field_error(name: str, message: str) -> CheckoutError:
    return CheckoutError(
        422, "validation_error", "One or more fields are invalid.", field_errors={name: [message]}
    )


def resolve_zone(slug: str) -> DeliveryZone:
    zone = DeliveryZone.objects.filter(slug=slug).first()
    if zone is None:
        raise field_error("zone", "Choose one of our delivery areas.")
    if not zone.is_active:
        raise CheckoutError(409, "zone_unavailable", "We don't deliver to this area at the moment.")
    return zone


def check_pin(zone: DeliveryZone, latitude, longitude) -> None:
    """Raise CheckoutError unless the pin fits the zone (A-4)."""
    try:
        result = get_geo_service().geocode(latitude, longitude)
    except GeoUnavailable as exc:
        raise CheckoutError(
            503, "geo_unavailable", "We can't check the pin right now. Please try again shortly."
        ) from exc
    if result.country_code != "KE" or result.county is None:
        raise CheckoutError(
            422,
            "address_outside_zone",
            "This pin is outside the areas we deliver to.",
            {"pin_county": None},
        )
    if result.county != zone.county:
        raise CheckoutError(
            422,
            "address_outside_zone",
            f"This pin is in {COUNTY_NAMES[result.county]}, not in {zone.name}. "
            "Choose the area the pin is in.",
            {"pin_county": result.county},
        )
    if zone.mode == DeliveryZone.Mode.FAST and not within_fast_radius(latitude, longitude):
        raise CheckoutError(
            422,
            "address_outside_zone",
            f"This pin is too far for fast delivery in {zone.name}. Choose a slot delivery area.",
            {"pin_county": result.county},
        )


def within_fast_radius(latitude, longitude) -> bool:
    """Straight line from the dispatch point (no API call). Without a dispatch
    point fast delivery cannot be checked, so no pin qualifies (and staff are told)."""
    store = StoreSettings.current()
    if store.dispatch_latitude is None or store.dispatch_longitude is None:
        logger.error("Fast zone in use but the store has no dispatch point set")
        return False
    distance = distance_km(store.dispatch_latitude, store.dispatch_longitude, latitude, longitude)
    return distance <= store.fast_radius_km


def _lock_customer(customer) -> None:
    get_user_model().objects.select_for_update().filter(pk=customer.pk).first()


def create_address(customer, data: dict) -> Address:
    if data.get("pin_confirmed") is not True:
        raise field_error("pin_confirmed", "Confirm the pin on the map first.")
    zone = resolve_zone(data["zone"])
    check_pin(zone, data["latitude"], data["longitude"])  # network: outside the transaction
    with transaction.atomic():
        _lock_customer(customer)
        if Address.objects.filter(customer=customer).count() >= MAX_ADDRESSES_PER_CUSTOMER:
            raise CheckoutError(
                409,
                "address_limit",
                f"You can save up to {MAX_ADDRESSES_PER_CUSTOMER} addresses. Delete one first.",
            )
        return Address.objects.create(
            customer=customer,
            label=data.get("label", ""),
            address_text=data["address_text"],
            landmark=data.get("landmark", ""),
            latitude=data["latitude"],
            longitude=data["longitude"],
            place_id=data.get("place_id") or "",
            zone=zone,
            county=zone.county,
        )


def customer_address(customer, public_id) -> Address:
    """The customer's own address, or 404 (another customer's id looks the same)."""
    from django.http import Http404

    address = (
        Address.objects.select_related("zone")
        .filter(customer=customer, public_id=public_id)
        .first()
    )
    if address is None:
        raise Http404
    return address


def update_address(customer, public_id, data: dict) -> Address:
    address = customer_address(customer, public_id)
    moving = any(name in data for name in PIN_FIELDS)
    zone = address.zone
    if moving:
        if data.get("pin_confirmed") is not True:
            raise field_error("pin_confirmed", "Confirm the new pin on the map first.")
        zone = resolve_zone(data["zone"]) if "zone" in data else address.zone
        if not zone.is_active:
            raise CheckoutError(
                409, "zone_unavailable", "We don't deliver to this area at the moment."
            )
        check_pin(
            zone, data.get("latitude", address.latitude), data.get("longitude", address.longitude)
        )
    with transaction.atomic():
        address = Address.objects.select_for_update().get(pk=address.pk)
        for name in ("label", "address_text", "landmark", "latitude", "longitude"):
            if name in data:
                setattr(address, name, data[name])
        if "place_id" in data:
            address.place_id = data["place_id"] or ""
        if moving:
            address.zone = zone
            address.county = zone.county
        address.save()
    address.zone = zone
    return address


def delete_address(customer, public_id) -> None:
    customer_address(customer, public_id).delete()


def address_data(address: Address) -> dict:
    zone = address.zone
    return {
        "id": address.public_id,
        "label": address.label,
        "address_text": address.address_text,
        "landmark": address.landmark,
        "latitude": address.latitude,
        "longitude": address.longitude,
        "place_id": address.place_id or None,
        "zone": {"slug": zone.slug, "name": zone.name, "county": zone.county, "mode": zone.mode},
        "county": address.county,
        "created_at": address.created_at,
        "updated_at": address.updated_at,
    }

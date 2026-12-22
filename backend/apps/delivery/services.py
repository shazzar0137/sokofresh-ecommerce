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
from decimal import Decimal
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
    # no_key: does not block inserts that reference the user (FOR KEY SHARE).
    get_user_model().objects.select_for_update(no_key=True).filter(pk=customer.pk).first()


def ensure_pin_still_fits(address: Address, zone: DeliveryZone) -> None:
    """A saved pin may stop fitting its zone after it was checked: staff can move a
    zone to another county, switch it to fast or move the dispatch point. Placement
    and the quote (CD-10, D-099) both refuse with 422 ``address_outside_zone``, so a
    quote never promises what placement refuses. No Google call."""
    if address.county != zone.county or (
        zone.mode == DeliveryZone.Mode.FAST
        and not within_fast_radius(address.latitude, address.longitude)
    ):
        raise CheckoutError(
            422,
            "address_outside_zone",
            f"This address no longer fits {zone.name}. Edit the pin or choose another area.",
            {"pin_county": address.county},
        )


def _refuse_if_at_limit(customer) -> None:
    if Address.objects.filter(customer=customer).count() >= MAX_ADDRESSES_PER_CUSTOMER:
        raise CheckoutError(
            409,
            "address_limit",
            f"You can save up to {MAX_ADDRESSES_PER_CUSTOMER} addresses. Delete one first.",
        )


def audit_address(address: Address, actor, action: str) -> None:
    """D-098 (KI-041): record that an address was created, changed or deleted, by
    whom and when, with the address id only. The street, landmark, label, pin and
    place id are never copied into the log (written in the same transaction)."""
    from auditlog.models import LogEntry
    from django.contrib.contenttypes.models import ContentType

    LogEntry.objects.create(
        content_type=ContentType.objects.get_for_model(Address),
        object_pk=str(address.pk),
        object_id=address.pk,
        object_repr=f"Address {address.public_id}",
        action={
            "create": LogEntry.Action.CREATE,
            "update": LogEntry.Action.UPDATE,
            "delete": LogEntry.Action.DELETE,
        }[action],
        changes=None,
        actor=actor,
    )


def create_address(customer, data: dict) -> Address:
    if data.get("pin_confirmed") is not True:
        raise field_error("pin_confirmed", "Confirm the pin on the map first.")
    zone = resolve_zone(data["zone"])
    # Cheap check first, so a customer at the limit costs no Google call (review
    # SEC-104); the locked re-count below stays the real rule.
    _refuse_if_at_limit(customer)
    check_pin(zone, data["latitude"], data["longitude"])  # network: outside the transaction
    with transaction.atomic():
        _lock_customer(customer)
        _refuse_if_at_limit(customer)
        address = Address.objects.create(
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
        audit_address(address, customer, "create")
        return address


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


UPDATE_ATTEMPTS = 3


def update_address(customer, public_id, data: dict) -> Address:
    """Change an address. A pin or zone change is checked against Google first
    (outside the transaction); under the row lock the pin and zone are compared
    with the ones checked, and if a parallel change moved them the check runs
    again, so a pin/zone pair that was never checked is never saved."""
    from django.http import Http404

    moving = any(name in data for name in PIN_FIELDS)
    if moving and data.get("pin_confirmed") is not True:
        customer_address(customer, public_id)  # 404 first for another customer's id
        raise field_error("pin_confirmed", "Confirm the new pin on the map first.")
    for _attempt in range(UPDATE_ATTEMPTS):
        address = customer_address(customer, public_id)
        zone = address.zone
        checked = None
        if moving:
            zone = resolve_zone(data["zone"]) if "zone" in data else address.zone
            if not zone.is_active:
                raise CheckoutError(
                    409, "zone_unavailable", "We don't deliver to this area at the moment."
                )
            latitude = data.get("latitude", address.latitude)
            longitude = data.get("longitude", address.longitude)
            check_pin(zone, latitude, longitude)
            checked = (Decimal(latitude), Decimal(longitude), zone.pk)
        with transaction.atomic():
            locked = (
                Address.objects.select_for_update().filter(pk=address.pk, customer=customer).first()
            )
            if locked is None:
                raise Http404
            if moving:
                final = (
                    Decimal(data.get("latitude", locked.latitude)),
                    Decimal(data.get("longitude", locked.longitude)),
                    zone.pk if "zone" in data else locked.zone_id,
                )
                if final != checked:
                    continue  # a parallel change moved the pin or zone: check again
            for name in ("label", "address_text", "landmark", "latitude", "longitude"):
                if name in data:
                    setattr(locked, name, data[name])
            if "place_id" in data:
                locked.place_id = data["place_id"] or ""
            if moving:
                locked.zone = zone
                locked.county = zone.county
            locked.save()
            audit_address(locked, customer, "update")
        locked.zone = zone if moving else address.zone
        return locked
    raise CheckoutError(
        503, "geo_unavailable", "We can't check the pin right now. Please try again shortly."
    )


def delete_address(customer, public_id) -> None:
    """Lock the row first (WS-3 review DB M-1): an order being placed with this
    address holds a no-key lock on it, so the delete waits until that order is
    committed and then its collector sees the order and sets its link to NULL,
    instead of deleting under it and failing at commit (a 500)."""
    from django.http import Http404

    customer_address(customer, public_id)  # 404 for another customer's id
    with transaction.atomic():
        address = (
            Address.objects.select_for_update()
            .filter(customer=customer, public_id=public_id)
            .first()
        )
        if address is None:  # deleted meanwhile
            raise Http404
        audit_address(address, customer, "delete")
        address.delete()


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

"""GeoService: the only place SokoFresh talks to Google Maps Platform (ADR-0013).

Two operations, behind one interface:
- ``geocode(lat, lng)``: the pin's country and county, a **temporary check** when
  an address is saved (A-4). Nothing Google returns is stored: the address keeps
  our own zone's county once the check passes.
- ``eta_minutes(origin, destination)``: driving minutes for the fast-delivery
  estimate in the quote (Routes API). Never called while an order is placed.

``GoogleGeoService`` calls Google through ``apps.core.http.outbound_client``
(host allow-list, timeout); ``FakeGeoService`` answers from a small fixed table
and makes no network call (development, tests and CI). Production refuses the
fake, except on a CI runner with an explicit flag (prod.py, like the CI SMS
backend). Choose with ``GEO_BACKEND``; the server key is the setting
``GOOGLE_MAPS_SERVER_KEY``, read from ``DJANGO_GOOGLE_MAPS_SERVER_KEY`` (backend
environment only, never sent to browsers, never logged).

Straight-line distance (``distance_km``) is worked out here, without any API.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from decimal import Decimal

import httpx
from django.conf import settings
from django.utils.module_loading import import_string

from apps.core.http import outbound_client

logger = logging.getLogger(__name__)

COUNTIES = ("nairobi", "kiambu", "kajiado", "machakos")


class GeoUnavailable(Exception):
    """Google could not answer (network, quota, key or server error)."""


@dataclass(frozen=True)
class GeoResult:
    country_code: str | None  # ISO 3166-1 alpha-2, e.g. "KE"
    county: str | None  # one of COUNTIES, or None (another county, or not in Kenya)


def distance_km(lat1, lng1, lat2, lng2) -> float:
    """Great-circle distance (haversine), in kilometres."""
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    dp = p2 - p1
    dl = math.radians(float(lng2) - float(lng1))
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(a))


def county_from_name(name: str) -> str | None:
    """ "Nairobi County", "Kiambu", "Machakos county" -> our county code, else None."""
    words = name.lower().replace("county", " ").replace("city", " ").split()
    candidate = " ".join(words)
    return candidate if candidate in COUNTIES else None


class BaseGeoService:
    #: True for backends that never call Google (refused in production).
    never_calls_google = False

    def geocode(self, lat: Decimal, lng: Decimal) -> GeoResult:  # pragma: no cover - interface
        raise NotImplementedError

    def eta_minutes(self, origin, destination) -> int:  # pragma: no cover - interface
        """Driving minutes from origin to destination, each (lat, lng)."""
        raise NotImplementedError


class FakeGeoService(BaseGeoService):
    """No network. Counties from rough boxes (good enough for development and
    tests; not a map). Points are checked in this order, so the Nairobi box
    wins where boxes overlap. ETA: straight line at 30 km/h."""

    never_calls_google = True
    #: Development and tests; production only on a CI runner (prod.py).
    ci_allowed = True

    BOXES = (  # county, min lat, max lat, min lng, max lng
        ("nairobi", -1.45, -1.16, 36.66, 37.10),
        ("kiambu", -1.30, -0.75, 36.45, 37.20),
        ("machakos", -1.90, -0.75, 37.00, 37.75),
        ("kajiado", -3.20, -1.40, 36.10, 37.90),
    )
    KENYA = (-4.75, 5.05, 33.90, 41.95)

    def geocode(self, lat, lng) -> GeoResult:
        lat, lng = float(lat), float(lng)
        lo, hi, west, east = self.KENYA
        if not (lo <= lat <= hi and west <= lng <= east):
            return GeoResult(country_code=None, county=None)
        for county, min_lat, max_lat, min_lng, max_lng in self.BOXES:
            if min_lat <= lat <= max_lat and min_lng <= lng <= max_lng:
                return GeoResult(country_code="KE", county=county)
        return GeoResult(country_code="KE", county=None)

    def eta_minutes(self, origin, destination) -> int:
        return max(1, math.ceil(distance_km(*origin, *destination) / 30 * 60))


class GoogleGeoService(BaseGeoService):
    GEOCODE_BASE = "https://maps.googleapis.com"
    ROUTES_BASE = "https://routes.googleapis.com"

    def __init__(self) -> None:
        self.key = settings.GOOGLE_MAPS_SERVER_KEY
        if not self.key:
            raise GeoUnavailable("GOOGLE_MAPS_SERVER_KEY is not set")

    def geocode(self, lat, lng) -> GeoResult:
        params = {"latlng": f"{Decimal(lat):f},{Decimal(lng):f}", "key": self.key}
        try:
            with outbound_client(self.GEOCODE_BASE) as client:
                response = client.get("/maps/api/geocode/json", params=params)
            response.raise_for_status()
            body = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            # Never log the URL: it carries the key.
            logger.warning("Geocoding failed: %s", type(exc).__name__)
            # "from None": the httpx error text holds the URL, key included.
            raise GeoUnavailable("geocoding failed") from None
        try:
            return self._parse_geocode(body)
        except (AttributeError, TypeError) as exc:
            logger.warning("Geocoding answer had an unexpected shape: %s", type(exc).__name__)
            raise GeoUnavailable("geocoding answer malformed") from None

    @staticmethod
    def _parse_geocode(body) -> GeoResult:
        status = body.get("status")
        if status == "ZERO_RESULTS":
            return GeoResult(country_code=None, county=None)
        if status != "OK":
            logger.warning("Geocoding answered %s", status)
            raise GeoUnavailable(f"geocoding status {status}")
        country = county = None
        for result in body.get("results", []):
            for component in result.get("address_components", []):
                types = component.get("types", [])
                if "country" in types and country is None:
                    country = component.get("short_name")
                if "administrative_area_level_1" in types and county is None:
                    name = component.get("long_name", "")
                    if not isinstance(name, str):
                        raise TypeError("long_name is not text")
                    county = county_from_name(name)
        if country != "KE":
            county = None
        return GeoResult(country_code=country, county=county)

    def eta_minutes(self, origin, destination) -> int:
        def point(lat_lng):
            lat, lng = lat_lng
            return {"location": {"latLng": {"latitude": float(lat), "longitude": float(lng)}}}

        body = {
            "origin": point(origin),
            "destination": point(destination),
            "travelMode": "DRIVE",
            "routingPreference": "TRAFFIC_AWARE",
        }
        headers = {"X-Goog-Api-Key": self.key, "X-Goog-FieldMask": "routes.duration"}
        try:
            with outbound_client(self.ROUTES_BASE, headers=headers) as client:
                response = client.post("/directions/v2:computeRoutes", json=body)
            response.raise_for_status()
            duration = response.json()["routes"][0]["duration"]  # e.g. "1234s"
            seconds = int(str(duration).rstrip("s"))
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
            logger.warning("Routes failed: %s", type(exc).__name__)
            raise GeoUnavailable("routes failed") from None
        return max(1, math.ceil(seconds / 60))


def get_geo_service() -> BaseGeoService:
    return import_string(settings.GEO_BACKEND)()

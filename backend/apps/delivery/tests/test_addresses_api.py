"""Saved addresses (contract v0.4.0 C-1…C-4; A-4 pin check, owner-only access).

The fake GeoService answers from fixed boxes (no network): Kilimani is in
Nairobi, Thika in Kiambu, Mombasa in Kenya but not in our counties, Dar es
Salaam outside Kenya."""

from decimal import Decimal

import pytest
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.geo import FakeGeoService, GeoUnavailable
from apps.delivery.models import Address, DeliveryZone
from apps.orders.tests.factories import make_address, make_order
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db

URL = "/api/v1/addresses"
KILIMANI = ("-1.292100", "36.787600")
THIKA = ("-1.033300", "37.069300")
MOMBASA = ("-4.043000", "39.668000")
DAR = ("-6.792000", "39.208000")
CALLS = []


class CountingGeo(FakeGeoService):
    def geocode(self, lat, lng):
        CALLS.append((lat, lng))
        return super().geocode(lat, lng)


class DownGeo(FakeGeoService):
    def geocode(self, lat, lng):
        raise GeoUnavailable("down")


@pytest.fixture(autouse=True)
def counting_geo(settings):
    CALLS.clear()
    settings.GEO_BACKEND = "apps.delivery.tests.test_addresses_api.CountingGeo"


@pytest.fixture
def customer():
    return UserFactory()


@pytest.fixture
def client(customer):
    c = Client()
    c.force_login(customer)
    return c


@pytest.fixture
def kilimani():
    return DeliveryZoneFactory(slug="kilimani", name="Kilimani", county="nairobi", mode="slots")


def _body(zone="kilimani", point=KILIMANI, **extra):
    body = {
        "label": "Home",
        "address_text": "Apartment 4B, Argwings Kodhek Road",
        "landmark": "Opposite the petrol station",
        "latitude": point[0],
        "longitude": point[1],
        "place_id": None,
        "zone": zone,
        "pin_confirmed": True,
    }
    body.update(extra)
    return body


def _post(client, body):
    return client.post(URL, body, content_type="application/json")


def _patch(client, public_id, body):
    return client.patch(f"{URL}/{public_id}", body, content_type="application/json")


def _fields(response):
    return {e["field"] for e in response.json()["errors"]}


# --- Create ------------------------------------------------------------------------


def test_save_an_address_with_a_confirmed_pin(client, customer, kilimani):
    response = _post(client, _body(county="kiambu"))  # a client county is ignored
    assert response.status_code == 201, response.content
    body = response.json()
    assert body["zone"] == {
        "slug": "kilimani",
        "name": "Kilimani",
        "county": "nairobi",
        "mode": "slots",
    }
    assert body["county"] == "nairobi"  # our zone's county, never the client's
    assert body["place_id"] is None and body["latitude"] == "-1.292100"
    saved = Address.objects.get(public_id=body["id"])
    assert saved.customer == customer and saved.county == "nairobi"
    assert len(CALLS) == 1


def test_the_pin_must_be_confirmed(client, kilimani):
    for value in (False, None):
        response = _post(client, _body(pin_confirmed=value))
        assert response.status_code == 422
        assert "pin_confirmed" in _fields(response)
    assert not Address.objects.exists() and CALLS == []


def test_unknown_zone_is_a_field_error_and_inactive_is_409(client, kilimani):
    response = _post(client, _body(zone="nowhere"))
    assert response.status_code == 422 and "zone" in _fields(response)
    DeliveryZone.objects.filter(pk=kilimani.pk).update(is_active=False)
    response = _post(client, _body())
    assert response.status_code == 409 and response.json()["code"] == "zone_unavailable"
    assert CALLS == []  # no Google call for a zone we cannot serve


@pytest.mark.parametrize(
    ("point", "pin_county"),
    [(THIKA, "kiambu"), (MOMBASA, None), (DAR, None)],
)
def test_a_pin_outside_the_zones_county_is_refused(client, kilimani, point, pin_county):
    response = _post(client, _body(point=point))
    assert response.status_code == 422
    problem = response.json()
    assert problem["code"] == "address_outside_zone"
    assert problem["pin_county"] == pin_county
    assert not Address.objects.exists()


@pytest.mark.parametrize(
    ("lat", "lng"),
    [("90.000001", "36.8"), ("-90.000001", "36.8"), ("-1.29", "180.000001"), ("x", "1")],
)
def test_coordinates_out_of_range_are_field_errors(client, kilimani, lat, lng):
    response = _post(client, _body(point=(lat, lng)))
    assert response.status_code == 422 and response.json()["code"] == "validation_error"
    assert CALLS == []


def test_map_check_unavailable_saves_nothing(client, kilimani, settings):
    settings.GEO_BACKEND = "apps.delivery.tests.test_addresses_api.DownGeo"
    response = _post(client, _body())
    assert response.status_code == 503 and response.json()["code"] == "geo_unavailable"
    assert not Address.objects.exists()


def test_at_most_20_addresses(client, customer, kilimani):
    for _ in range(20):
        make_address(customer, kilimani)
    response = _post(client, _body())
    assert response.status_code == 409 and response.json()["code"] == "address_limit"
    assert Address.objects.filter(customer=customer).count() == 20


# --- Fast zones: straight-line radius from the dispatch point ------------------------


@pytest.fixture
def fast_zone():
    return DeliveryZoneFactory(
        slug="fast-nairobi", county="nairobi", mode="fast", eta_min_minutes=45, eta_max_minutes=90
    )


def _dispatch(lat, lng, radius):
    StoreSettings.objects.filter(pk=StoreSettings.current().pk).update(
        dispatch_latitude=Decimal(lat), dispatch_longitude=Decimal(lng), fast_radius_km=radius
    )


def test_fast_zone_pin_within_the_radius(client, fast_zone):
    _dispatch("-1.286389", "36.817223", 5)  # central Nairobi; Kilimani about 3.4 km away
    assert _post(client, _body(zone="fast-nairobi")).status_code == 201


def test_fast_zone_pin_beyond_the_radius(client, fast_zone):
    _dispatch("-1.286389", "36.817223", 3)
    response = _post(client, _body(zone="fast-nairobi"))
    assert response.status_code == 422
    assert response.json()["code"] == "address_outside_zone"
    assert response.json()["pin_county"] == "nairobi"


def test_fast_zone_without_a_dispatch_point_accepts_no_pin(client, fast_zone):
    response = _post(client, _body(zone="fast-nairobi"))
    assert response.status_code == 422 and response.json()["code"] == "address_outside_zone"


# --- List, change, delete: owner only ------------------------------------------------


def test_list_shows_only_my_addresses_newest_first(client, customer, kilimani):
    first = make_address(customer, kilimani, label="Old")
    second = make_address(customer, kilimani, label="New")
    make_address(UserFactory(), kilimani, label="Not mine")
    labels = [a["label"] for a in client.get(URL).json()]
    assert labels == ["New", "Old"]
    assert {first.public_id, second.public_id}


def test_changing_text_does_not_call_google(client, customer, kilimani):
    address = make_address(customer, kilimani)
    response = _patch(client, address.public_id, {"label": "Office", "landmark": "Blue gate"})
    assert response.status_code == 200
    assert response.json()["label"] == "Office" and response.json()["landmark"] == "Blue gate"
    assert CALLS == []


def test_moving_the_pin_needs_confirmation_and_a_new_check(client, customer, kilimani):
    address = make_address(customer, kilimani)
    response = _patch(client, address.public_id, {"latitude": THIKA[0], "longitude": THIKA[1]})
    assert response.status_code == 422 and "pin_confirmed" in _fields(response)
    response = _patch(
        client,
        address.public_id,
        {"latitude": THIKA[0], "longitude": THIKA[1], "pin_confirmed": True},
    )
    assert response.status_code == 422 and response.json()["pin_county"] == "kiambu"
    address.refresh_from_db()
    assert address.latitude == Decimal("-1.292100")  # unchanged


def test_moving_to_another_zone_stores_that_zones_county(client, customer, kilimani):
    thika = DeliveryZoneFactory(slug="thika", county="kiambu", mode="slots")
    address = make_address(customer, kilimani)
    response = _patch(
        client,
        address.public_id,
        {"latitude": THIKA[0], "longitude": THIKA[1], "zone": "thika", "pin_confirmed": True},
    )
    assert response.status_code == 200, response.content
    assert response.json()["county"] == "kiambu" and response.json()["zone"]["slug"] == "thika"
    assert thika.pk


def test_another_customers_address_is_404(client, kilimani):
    theirs = make_address(UserFactory(), kilimani)
    assert _patch(client, theirs.public_id, {"label": "Mine now"}).status_code == 404
    assert client.delete(f"{URL}/{theirs.public_id}").status_code == 404
    theirs.refresh_from_db()
    assert theirs.label == "Home"


def test_delete_keeps_placed_orders(client, customer, kilimani):
    address = make_address(customer, kilimani)
    order = make_order(customer, address=address)
    assert client.delete(f"{URL}/{address.public_id}").status_code == 204
    order.refresh_from_db()
    assert order.address is None and order.address_text  # the order keeps its copy
    assert client.delete(f"{URL}/{address.public_id}").status_code == 404


# --- Parallel changes (M3 security review SEC-001, DB review L6) ---------------------

PARALLEL = []  # callables run inside the next geocode, as if another request committed


class ParallelGeo(CountingGeo):
    def geocode(self, lat, lng):
        result = super().geocode(lat, lng)
        pending = PARALLEL[:]  # only what was queued before this check
        del PARALLEL[:]
        for change in pending:
            change()
        return result


@pytest.fixture
def parallel_geo(settings):
    PARALLEL.clear()
    settings.GEO_BACKEND = "apps.delivery.tests.test_addresses_api.ParallelGeo"
    yield
    PARALLEL.clear()


def test_a_parallel_pin_change_makes_the_check_run_again(client, customer, kilimani, parallel_geo):
    """Request A moves only the latitude; while Google checks it, request B moves
    the zone and longitude. A must not save A's latitude + B's longitude + zone
    unchecked: it checks the combined pin against the current zone again."""
    thika = DeliveryZoneFactory(slug="thika", county="kiambu", mode="slots")
    address = make_address(customer, kilimani)
    PARALLEL.append(
        lambda: Address.objects.filter(pk=address.pk).update(
            longitude=Decimal(THIKA[1]), zone=thika, county="kiambu"
        )
    )
    new_latitude = "-1.300000"
    response = _patch(client, address.public_id, {"latitude": new_latitude, "pin_confirmed": True})
    assert len(CALLS) == 2  # checked, then checked again after the parallel change
    assert tuple(map(Decimal, CALLS[1])) == (Decimal(new_latitude), Decimal(THIKA[1]))
    address.refresh_from_db()
    if response.status_code == 200:
        # Whatever was saved is exactly the pin and zone of the second check.
        assert (address.latitude, address.longitude) == (Decimal(new_latitude), Decimal(THIKA[1]))
        assert address.zone_id == thika.pk and address.county == "kiambu"
    else:
        assert response.status_code == 422
        assert address.latitude == Decimal("-1.292100")  # A saved nothing


def test_a_pin_change_that_keeps_losing_the_race_saves_nothing(
    client, customer, kilimani, parallel_geo
):
    address = make_address(customer, kilimani)
    step = [0]

    def nudge():
        step[0] += 1
        Address.objects.filter(pk=address.pk).update(
            longitude=Decimal("36.787600") + Decimal(step[0]) / 1_000_000
        )
        PARALLEL.append(nudge)  # and again on the next check

    PARALLEL.append(nudge)
    response = _patch(client, address.public_id, {"latitude": "-1.300000", "pin_confirmed": True})
    assert response.status_code == 503 and response.json()["code"] == "geo_unavailable"
    address.refresh_from_db()
    assert address.latitude == Decimal("-1.292100")


def test_an_address_deleted_during_the_check_is_404_not_500(
    client, customer, kilimani, parallel_geo
):
    address = make_address(customer, kilimani)
    PARALLEL.append(lambda: Address.objects.filter(pk=address.pk).delete())
    response = _patch(
        client,
        address.public_id,
        {"latitude": KILIMANI[0], "longitude": KILIMANI[1], "pin_confirmed": True},
    )
    assert response.status_code == 404

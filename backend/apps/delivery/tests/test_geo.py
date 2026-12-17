"""GeoService (ADR-0013): Google answers are simulated with respx; nothing leaves
the machine. The fake backend needs no network."""

import json
from decimal import Decimal

import httpx
import pytest
import respx

from apps.delivery.geo import (
    FakeGeoService,
    GeoResult,
    GeoUnavailable,
    GoogleGeoService,
    county_from_name,
    distance_km,
    get_geo_service,
)

GEOCODE = "https://maps.googleapis.com/maps/api/geocode/json"
ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes"
KILIMANI = (Decimal("-1.292100"), Decimal("36.787600"))
THIKA = (Decimal("-1.033300"), Decimal("37.069300"))


@pytest.fixture
def google(settings):
    settings.GOOGLE_MAPS_SERVER_KEY = "test-key-not-real"
    return GoogleGeoService()


def _geocode_body(county_long, country="KE", status="OK"):
    return {
        "status": status,
        "results": [
            {
                "formatted_address": "Somewhere",
                "address_components": [
                    {"long_name": "Kilimani", "short_name": "Kilimani", "types": ["sublocality"]},
                    {
                        "long_name": county_long,
                        "short_name": county_long,
                        "types": ["administrative_area_level_1", "political"],
                    },
                    {"long_name": "Kenya", "short_name": country, "types": ["country"]},
                ],
            }
        ],
    }


def test_distance_km_matches_known_values():
    assert distance_km(0, 0, 0, 0) == 0
    # Kilimani to Thika town: about 42 km in a straight line.
    assert 40 < distance_km(*KILIMANI, *THIKA) < 45
    assert distance_km(*KILIMANI, *THIKA) == pytest.approx(distance_km(*THIKA, *KILIMANI))


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("Nairobi County", "nairobi"),
        ("Nairobi City", "nairobi"),
        ("Kiambu", "kiambu"),
        ("machakos county", "machakos"),
        ("Kajiado County", "kajiado"),
        ("Mombasa County", None),
        ("", None),
    ],
)
def test_county_names_from_google(name, expected):
    assert county_from_name(name) == expected


# --- Fake -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("point", "expected"),
    [
        (KILIMANI, GeoResult("KE", "nairobi")),
        (THIKA, GeoResult("KE", "kiambu")),
        ((Decimal("-1.517"), Decimal("37.263")), GeoResult("KE", "machakos")),
        ((Decimal("-2.100"), Decimal("36.780")), GeoResult("KE", "kajiado")),
        ((Decimal("-4.043"), Decimal("39.668")), GeoResult("KE", None)),  # Mombasa
        ((Decimal("-6.792"), Decimal("39.208")), GeoResult(None, None)),  # Dar es Salaam
    ],
)
def test_fake_geocode(point, expected):
    assert FakeGeoService().geocode(*point) == expected


def test_fake_eta_and_default_backend(settings):
    assert FakeGeoService().eta_minutes(KILIMANI, KILIMANI) == 1
    assert FakeGeoService().eta_minutes(KILIMANI, THIKA) > 60
    assert isinstance(get_geo_service(), FakeGeoService)  # development and tests


# --- Google, simulated ------------------------------------------------------------


@respx.mock
def test_google_geocode_reads_country_and_county(google):
    route = respx.get(GEOCODE).mock(
        return_value=httpx.Response(200, json=_geocode_body("Nairobi County"))
    )
    assert google.geocode(*KILIMANI) == GeoResult("KE", "nairobi")
    sent = route.calls.last.request.url
    assert sent.params["latlng"] == "-1.292100,36.787600"
    assert sent.params["key"] == "test-key-not-real"


@respx.mock
def test_google_geocode_outside_kenya_has_no_county(google):
    respx.get(GEOCODE).mock(
        return_value=httpx.Response(200, json=_geocode_body("Kiambu", country="TZ"))
    )
    assert google.geocode(*KILIMANI) == GeoResult("TZ", None)


@respx.mock
def test_google_geocode_zero_results_is_outside(google):
    respx.get(GEOCODE).mock(
        return_value=httpx.Response(200, json={"status": "ZERO_RESULTS", "results": []})
    )
    assert google.geocode(*KILIMANI) == GeoResult(None, None)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(500),
        httpx.Response(200, json={"status": "OVER_QUERY_LIMIT", "results": []}),
        httpx.Response(200, json={"status": "REQUEST_DENIED", "results": []}),
        httpx.Response(200, content=b"not json"),
    ],
)
@respx.mock
def test_google_geocode_failures_are_unavailable(google, response, caplog):
    respx.get(GEOCODE).mock(return_value=response)
    with pytest.raises(GeoUnavailable):
        google.geocode(*KILIMANI)
    assert "test-key-not-real" not in caplog.text


@respx.mock
def test_google_geocode_network_error_is_unavailable(google, caplog):
    respx.get(GEOCODE).mock(side_effect=httpx.ConnectTimeout("slow"))
    with pytest.raises(GeoUnavailable):
        google.geocode(*KILIMANI)
    assert "test-key-not-real" not in caplog.text


@respx.mock
def test_google_eta_uses_routes(google):
    route = respx.post(ROUTES).mock(
        return_value=httpx.Response(200, json={"routes": [{"duration": "1234s"}]})
    )
    assert google.eta_minutes(KILIMANI, THIKA) == 21  # 1234 s, rounded up
    request = route.calls.last.request
    assert request.headers["X-Goog-Api-Key"] == "test-key-not-real"
    assert request.headers["X-Goog-FieldMask"] == "routes.duration"
    body = json.loads(request.content)
    assert body["travelMode"] == "DRIVE"
    assert body["origin"]["location"]["latLng"] == {"latitude": -1.2921, "longitude": 36.7876}


@pytest.mark.parametrize(
    "response",
    [httpx.Response(403), httpx.Response(200, json={}), httpx.Response(200, json={"routes": []})],
)
@respx.mock
def test_google_eta_failures_are_unavailable(google, response):
    respx.post(ROUTES).mock(return_value=response)
    with pytest.raises(GeoUnavailable):
        google.eta_minutes(KILIMANI, THIKA)


def test_google_without_a_key_is_unavailable(settings):
    settings.GOOGLE_MAPS_SERVER_KEY = ""
    with pytest.raises(GeoUnavailable):
        GoogleGeoService()


def test_google_hosts_are_on_the_outbound_allow_list(settings):
    assert {"maps.googleapis.com", "routes.googleapis.com"} <= set(
        settings.OUTBOUND_HTTP_ALLOWED_HOSTS
    )


# --- M3 security review SEC-002 / SEC-003 ----------------------------------------------


@respx.mock
@pytest.mark.parametrize("status", [403, 500])
def test_a_google_error_does_not_carry_the_key_onward(google, status):
    """httpx puts the whole URL (key included) in its error text; the error we
    raise must not chain it, so no traceback or error report can show the key."""
    respx.get(GEOCODE).mock(return_value=httpx.Response(status))
    with pytest.raises(GeoUnavailable) as caught:
        google.geocode(*KILIMANI)
    assert caught.value.__cause__ is None
    assert caught.value.__suppress_context__ is True
    assert "test-key-not-real" not in str(caught.value)


@respx.mock
def test_a_routes_error_does_not_carry_the_key_onward(google):
    respx.post(ROUTES).mock(return_value=httpx.Response(500))
    with pytest.raises(GeoUnavailable) as caught:
        google.eta_minutes(KILIMANI, THIKA)
    assert caught.value.__cause__ is None and caught.value.__suppress_context__ is True


@respx.mock
@pytest.mark.parametrize(
    "body",
    [
        [],  # an array, not an object
        {"status": "OK", "results": "nope"},
        {"status": "OK", "results": [None]},
        {"status": "OK", "results": [{"address_components": [None]}]},
        {
            "status": "OK",
            "results": [
                {"address_components": [{"long_name": 7, "types": ["administrative_area_level_1"]}]}
            ],
        },
    ],
)
def test_a_strange_google_answer_is_unavailable_not_a_crash(google, body):
    respx.get(GEOCODE).mock(return_value=httpx.Response(200, json=body))
    with pytest.raises(GeoUnavailable):
        google.geocode(*KILIMANI)


def test_log_redaction_hides_a_key_in_a_url():
    from apps.core.logging import redact

    text = "GET https://maps.googleapis.com/maps/api/geocode/json?latlng=1,2&key=AIzaSECRET9 failed"
    assert "AIzaSECRET9" not in redact(text)
    assert "key=[redacted]" in redact(text)
    assert redact("the key=value in prose") == "the key=value in prose"

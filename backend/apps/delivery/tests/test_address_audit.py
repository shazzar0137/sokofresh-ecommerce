"""D-098 (KI-041): address create/change/delete is audited with who, when and the
address id only; no street, landmark, label, pin or place id in the log."""

import json

import pytest
from auditlog.models import LogEntry
from django.contrib.contenttypes.models import ContentType
from django.test import Client

from apps.accounts.tests.factories import UserFactory
from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import Address

from .test_addresses_api import _body, _patch, _post


@pytest.fixture(autouse=True)
def counting_geo(settings):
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


pytestmark = pytest.mark.django_db

SECRETS = (
    "Home",
    "Office",
    "Argwings",
    "petrol station",
    "-1.29",
    "36.78",
    "ChIJ-test-place",
)


def _entries():
    return list(
        LogEntry.objects.filter(content_type=ContentType.objects.get_for_model(Address)).order_by(
            "id"
        )
    )


def _text(entry) -> str:
    values = {
        field.name: getattr(entry, field.name)
        for field in LogEntry._meta.concrete_fields
        if field.name not in {"content_type", "actor", "timestamp"}
    }
    return json.dumps(values, default=str)


def test_create_change_and_delete_are_audited_by_id_only(client, customer, kilimani):
    created = _post(client, _body(place_id="ChIJ-test-place"))
    assert created.status_code == 201, created.json()
    address_id = created.json()["id"]
    changed = _patch(
        client,
        address_id,
        {"label": "Office", "latitude": "-1.293000", "pin_confirmed": True},
    )
    assert changed.status_code == 200, changed.json()
    assert client.delete(f"/api/v1/addresses/{address_id}").status_code == 204
    entries = _entries()
    assert [e.action for e in entries] == [
        LogEntry.Action.CREATE,
        LogEntry.Action.UPDATE,
        LogEntry.Action.DELETE,
    ]
    for entry in entries:
        assert entry.actor == customer and entry.timestamp is not None
        assert entry.object_repr == f"Address {address_id}"
        assert entry.changes is None and entry.serialized_data is None
        text = _text(entry)
        for secret in SECRETS:
            assert secret not in text, (secret, text)


def test_a_refused_change_writes_no_audit_entry(client, customer, kilimani):
    address_id = _post(client, _body()).json()["id"]
    response = _patch(client, address_id, {"latitude": "-1.300000"})  # pin not confirmed
    assert response.status_code == 422
    assert [e.action for e in _entries()] == [LogEntry.Action.CREATE]

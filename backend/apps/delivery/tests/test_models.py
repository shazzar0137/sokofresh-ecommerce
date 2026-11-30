"""Delivery zones: database rules and validation."""

import pytest
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction

from apps.catalogue.tests.factories import DeliveryZoneFactory
from apps.delivery.models import DeliveryZone

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    "fields",
    [
        {"county": "mombasa"},
        {"mode": "drone"},
        {"free_delivery_threshold_kes": 0},
        {"mode": "fast", "eta_min_minutes": 30},  # max missing
        {"eta_min_minutes": 30, "eta_max_minutes": 60},  # slot zones have no ETA
        {"mode": "fast", "eta_min_minutes": 60, "eta_max_minutes": 30},
        {"mode": "fast", "eta_min_minutes": 0, "eta_max_minutes": 30},
        {"slug": "Not A Slug"},
        {"name": ""},
    ],
)
def test_database_rejects_invalid_zones(fields):
    zone = DeliveryZoneFactory()
    with pytest.raises(IntegrityError), transaction.atomic():
        DeliveryZone.objects.filter(pk=zone.pk).update(**fields)


def test_valid_fast_zone_with_eta():
    zone = DeliveryZoneFactory(mode="fast", eta_min_minutes=30, eta_max_minutes=60, fee_kes=0)
    zone.full_clean()


@pytest.mark.parametrize(
    "eta",
    [{"eta_min_minutes": 30}, {"eta_min_minutes": 60, "eta_max_minutes": 30}],
)
def test_eta_validation_messages(eta):
    zone = DeliveryZoneFactory.build(mode="fast", **eta)
    with pytest.raises(ValidationError) as exc:
        zone.full_clean()
    assert "eta_max_minutes" in exc.value.message_dict


def test_slot_zone_with_an_estimate_is_a_form_error():
    zone = DeliveryZoneFactory.build(mode="slots", eta_min_minutes=30, eta_max_minutes=60)
    with pytest.raises(ValidationError) as exc:
        zone.full_clean()
    assert "eta_min_minutes" in exc.value.message_dict

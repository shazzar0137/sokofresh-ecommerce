"""Read-only basket admin and the idle guest basket purge (Phase 5, Stage 5)."""

from datetime import timedelta

import pytest
from django.conf import settings
from django.core.management import call_command
from django.utils import timezone

from apps.accounts.tests.factories import UserFactory
from apps.basket.models import Basket, BasketLine
from apps.catalogue.tests.factories import ProductFactory

pytestmark = pytest.mark.django_db


def _basket(**kwargs):
    basket = Basket.objects.create(**kwargs)
    BasketLine.objects.create(basket=basket, product=ProductFactory(), quantity=1, price_seen_kes=1)
    return basket


def test_purge_deletes_only_idle_guest_baskets(settings):
    old = timezone.now() - timedelta(days=settings.GUEST_BASKET_MAX_IDLE_DAYS, minutes=1)
    idle_guest = _basket(guest_token="00000000-0000-0000-0000-00000000000a")
    fresh_guest = _basket(guest_token="00000000-0000-0000-0000-00000000000b")
    idle_customer = _basket(user=UserFactory())
    Basket.objects.filter(pk__in=[idle_guest.pk, idle_customer.pk]).update(updated_at=old)
    call_command("purge_guest_baskets")
    assert set(Basket.objects.values_list("pk", flat=True)) == {fresh_guest.pk, idle_customer.pk}
    assert BasketLine.objects.count() == 2


def test_staff_can_view_but_not_change_baskets(staff_user, admin_login):
    basket = _basket(guest_token="00000000-0000-0000-0000-00000000000c")
    client = admin_login(staff_user)
    base = f"/{settings.ADMIN_URL}basket/basket/"
    assert client.get(base).status_code == 200
    assert client.get(f"{base}{basket.pk}/change/").status_code == 200
    assert client.get(f"{base}add/").status_code == 403
    assert client.get(f"{base}{basket.pk}/delete/").status_code == 403
    response = client.post(f"{base}{basket.pk}/change/", {"zone": ""})
    assert response.status_code == 403

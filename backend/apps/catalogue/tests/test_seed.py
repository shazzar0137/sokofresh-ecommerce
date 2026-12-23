"""seed_demo_catalogue: labelled, repeatable, never touches real rows."""

import pytest
from django.core.management import CommandError, call_command

from apps.catalogue import demo_data
from apps.catalogue.models import Category, MealKit, Product
from apps.catalogue.tests.factories import CategoryFactory, DeliveryZoneFactory, ProductFactory
from apps.delivery.models import DeliveryZone
from apps.inventory.models import StockMovement
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db


def _seed(*args):
    call_command("seed_demo_catalogue", *args, verbosity=0)


def test_seed_creates_labelled_demo_data():
    _seed()
    assert Category.objects.count() == len(demo_data.CATEGORIES)
    assert Product.objects.filter(is_demo=True).count() == len(demo_data.PRODUCTS)
    assert MealKit.objects.filter(is_demo=True).count() == len(demo_data.MEAL_KITS)
    assert DeliveryZone.objects.filter(is_demo=True).count() == len(demo_data.ZONES)
    for product in Product.objects.all():
        assert "samples, not real" in product.description_en
    for kit in MealKit.objects.all():
        assert "samples, not real" in kit.description_en
        assert kit.items.count() >= 3
    sukuma = Product.objects.get(slug="sukuma-wiki")
    assert sukuma.stock_level.quantity_available == 40
    assert StockMovement.objects.filter(note__startswith="Demo seed").exists()


def test_categories_are_real_register_data_not_demo():
    _seed()
    assert list(Category.objects.order_by("sort_order").values_list("slug", flat=True)) == [
        "mboga",
        "matunda",
        "unga",
        "maziwa-mayai",
        "nyama-samaki",
        "vinywaji",
    ]


def test_seed_is_repeatable_and_resets_demo_rows():
    _seed()
    product = Product.objects.get(slug="tomatoes-1kg")
    product.price_kes = 130
    product.save()
    _seed()
    assert Product.objects.filter(slug="tomatoes-1kg").count() == 1
    assert Product.objects.get(slug="tomatoes-1kg").price_kes == 120
    assert MealKit.objects.count() == len(demo_data.MEAL_KITS)
    assert MealKit.objects.get(slug="ugali-na-sukuma").items.count() == 3


def test_seed_never_changes_real_rows_with_the_same_slug():
    category = CategoryFactory(slug="mboga", name_en="Greens (real)", name_sw="Mboga")
    real = ProductFactory(
        slug="sukuma-wiki", name_en="Real sukuma", price_kes=35, category=category
    )
    real_zone = DeliveryZoneFactory(slug="kilimani", fee_kes=99)
    _seed()
    real.refresh_from_db()
    real_zone.refresh_from_db()
    assert (real.name_en, real.price_kes, real.is_demo) == ("Real sukuma", 35, False)
    assert (real_zone.fee_kes, real_zone.is_demo) == (99, False)
    assert Category.objects.get(slug="mboga").name_en == "Greens (real)"
    # The kit that needs the real product's slug is skipped rather than using real data.
    assert not MealKit.objects.filter(slug="ugali-na-sukuma").exists()


def test_store_settings_only_with_the_flag_and_only_when_empty():
    _seed()
    assert StoreSettings.load().free_delivery_threshold_kes is None
    row = StoreSettings.load()
    row.low_stock_threshold = 3
    row.save()
    _seed("--with-store-settings")
    row.refresh_from_db()
    assert row.free_delivery_threshold_kes == 1500
    assert row.low_stock_threshold == 3  # already set by staff: kept
    # FB-3: no announcement; the storefront uses store-settings.has_demo_data.
    assert row.announcement_text == "" and not row.announcement_is_active


def test_remove_hides_demo_rows_and_undoes_only_demo_settings():
    real = ProductFactory(slug="real-thing")
    real_zone = DeliveryZoneFactory(slug="real-zone")
    _seed("--with-store-settings")
    row = StoreSettings.load()
    row.low_stock_threshold = 4  # staff changed it afterwards: keep
    row.save()
    _seed("--remove")
    for model in (Product, MealKit, DeliveryZone):
        assert not model.objects.filter(is_demo=True, is_active=True).exists()
        assert model.objects.filter(is_demo=True).exists()  # hidden, not deleted
    real.refresh_from_db()
    real_zone.refresh_from_db()
    assert real.is_active and real_zone.is_active
    row.refresh_from_db()
    assert row.free_delivery_threshold_kes is None
    assert row.low_stock_threshold == 4
    assert row.announcement_text == "" and not row.announcement_is_active


def test_a_real_kit_with_the_same_slug_is_never_changed():
    from apps.catalogue.tests.factories import MealKitFactory

    real = MealKitFactory(slug="pilau-night", price_kes=999)
    _seed()
    real.refresh_from_db()
    assert (real.price_kes, real.is_demo, real.items.count()) == (999, False, 0)


def test_refused_when_not_allowed(settings):
    settings.DEMO_SEED_ALLOWED = False
    with pytest.raises(CommandError, match="not allowed"):
        _seed()
    assert not Product.objects.exists()


def test_demo_flag_is_visible_in_the_api(client):
    _seed()
    item = client.get("/api/v1/products").json()["results"][0]
    assert item["is_demo"] is True
    assert client.get("/api/v1/delivery-zones").json()[0]["is_demo"] is True


def test_remove_clears_the_announcement_left_by_older_seeds():
    """FB-3: the seed no longer sets an announcement, but older ones did."""
    from apps.catalogue import demo_data

    row = StoreSettings.load()
    row.announcement_text = demo_data.STORE_SETTINGS["announcement_text"]
    row.announcement_is_active = True
    row.save()
    _seed("--remove")
    row.refresh_from_db()
    assert row.announcement_text == "" and not row.announcement_is_active


# --- Phase 6 (Q-6): demo slots and dispatch point ----------------------------------


def test_seed_adds_demo_slots_to_demo_slot_zones_once():
    from apps.delivery.models import DeliverySlot

    _seed()
    slot_zones = DeliveryZone.objects.filter(is_demo=True, mode="slots")
    assert slot_zones.exists()
    slots = DeliverySlot.objects.filter(zone__in=slot_zones)
    count = slots.count()
    assert 0 < count <= demo_data.SLOT_DAYS * len(demo_data.SLOT_TIMES) * slot_zones.count()
    assert all(s.is_demo and s.capacity == demo_data.SLOT_CAPACITY for s in slots)
    assert not DeliverySlot.objects.filter(zone__mode="fast").exists()
    _seed()  # repeatable: nothing doubled
    assert DeliverySlot.objects.filter(zone__in=slot_zones).count() == count


def test_seed_sets_a_demo_dispatch_point_only_with_the_flag_and_remove_undoes_it():
    from decimal import Decimal

    _seed()
    row = StoreSettings.current()
    assert row.dispatch_latitude is None
    _seed("--with-store-settings")
    row.refresh_from_db()
    assert (row.dispatch_latitude, row.dispatch_longitude) == tuple(
        map(Decimal, demo_data.DISPATCH_POINT)
    )
    _seed("--remove")
    row.refresh_from_db()
    assert row.dispatch_latitude is None


def test_remove_switches_demo_slots_off():
    from apps.delivery.models import DeliverySlot

    _seed()
    _seed("--remove")
    assert not DeliverySlot.objects.filter(is_demo=True, is_active=True).exists()

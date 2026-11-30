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
    assert "Demo data" in row.announcement_text and row.announcement_is_active


def test_remove_hides_demo_products_and_deletes_demo_kits_and_zones():
    real = ProductFactory(slug="real-thing")
    _seed()
    _seed("--remove")
    assert not MealKit.objects.filter(is_demo=True).exists()
    assert not DeliveryZone.objects.filter(is_demo=True).exists()
    assert not Product.objects.filter(is_demo=True, is_active=True).exists()
    real.refresh_from_db()
    assert real.is_active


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

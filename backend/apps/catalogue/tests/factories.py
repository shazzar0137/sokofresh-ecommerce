"""factory_boy factories for catalogue, inventory, store and delivery (test data only)."""

import factory

from apps.catalogue.models import Category, MealKit, MealKitItem, Product, ProductImage, Source
from apps.delivery.models import DeliveryZone


class CategoryFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Category
        django_get_or_create = ("slug",)

    slug = factory.Sequence(lambda n: f"category-{n}")
    name_en = factory.Sequence(lambda n: f"Category {n}")
    name_sw = factory.Sequence(lambda n: f"Aina {n}")


class SourceFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Source

    slug = factory.Sequence(lambda n: f"farm-{n}")
    name = factory.Sequence(lambda n: f"Test Farm {n}")
    location = "Kinangop"
    county = "Nyandarua"
    story = "A test farm."
    contact_name = "Private Contact"
    contact_phone = "+254700000999"
    contact_notes = "Staff-only note"


class ProductFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Product

    slug = factory.Sequence(lambda n: f"product-{n}")
    name_en = factory.Sequence(lambda n: f"Product {n}")
    name_sw = factory.Sequence(lambda n: f"Bidhaa {n}")
    category = factory.SubFactory(CategoryFactory)
    unit_label = "1kg"
    price_kes = 100


class ProductImageFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = ProductImage

    product = factory.SubFactory(ProductFactory)
    image = factory.django.ImageField(width=40, height=30, format="PNG")
    alt_text = "A test photo"


class MealKitFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = MealKit

    slug = factory.Sequence(lambda n: f"kit-{n}")
    name_en = factory.Sequence(lambda n: f"Kit {n}")
    price_kes = 300


class MealKitItemFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = MealKitItem

    meal_kit = factory.SubFactory(MealKitFactory)
    product = factory.SubFactory(ProductFactory)
    quantity = 1


class DeliveryZoneFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = DeliveryZone

    slug = factory.Sequence(lambda n: f"zone-{n}")
    name = factory.Sequence(lambda n: f"Zone {n}")
    county = DeliveryZone.County.NAIROBI
    mode = DeliveryZone.Mode.SLOTS
    fee_kes = 150

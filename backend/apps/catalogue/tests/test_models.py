"""Catalogue models: database rules, validation and calculated values."""

import io

import pytest
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction
from PIL import Image

from apps.catalogue.images import (
    MAX_IMAGE_BYTES,
    product_image_path,
    validate_image_file,
)
from apps.catalogue.models import MealKit, Product, discount_percent

from .factories import (
    CategoryFactory,
    MealKitFactory,
    MealKitItemFactory,
    ProductFactory,
    ProductImageFactory,
)

pytestmark = pytest.mark.django_db


def _integrity(fn):
    with pytest.raises(IntegrityError), transaction.atomic():
        fn()


@pytest.mark.parametrize(
    ("price", "was", "expected"),
    [
        (30, 50, 40),
        (120, 150, 20),
        (414, 450, 8),
        (99, 100, 1),
        # Where rounding matters: 66.7 % is shown as 66, never overstated as 67
        # (FR-03; integration review QA-4: every earlier case divided exactly).
        (1, 3, 66),
        (2, 3, 33),
        (199, 299, 33),
        (100, None, None),
        (100, 100, None),
    ],
)
def test_discount_percent_is_rounded_down(price, was, expected):
    assert discount_percent(price, was) == expected


def test_product_price_must_be_positive_in_the_database():
    product = ProductFactory()
    _integrity(lambda: Product.objects.filter(pk=product.pk).update(price_kes=0))


def test_was_price_must_be_above_price_in_the_database():
    product = ProductFactory(price_kes=100)
    _integrity(lambda: Product.objects.filter(pk=product.pk).update(compare_at_price_kes=100))
    _integrity(lambda: Product.objects.filter(pk=product.pk).update(compare_at_price_kes=50))
    Product.objects.filter(pk=product.pk).update(compare_at_price_kes=101)


def test_was_price_validation_message_for_staff():
    product = ProductFactory.build(price_kes=100, compare_at_price_kes=90)
    with pytest.raises(ValidationError) as exc:
        product.full_clean(exclude=["category"])
    assert "compare_at_price_kes" in exc.value.message_dict


def test_price_zero_is_a_validation_error():
    product = ProductFactory.build(price_kes=0)
    with pytest.raises(ValidationError) as exc:
        product.full_clean(exclude=["category"])
    assert "price_kes" in exc.value.message_dict


@pytest.mark.parametrize(
    "slug", ["Mboga", "mboga mboga", "-mboga", "mboga--x", "mboga_x", "mboga-"]
)
def test_slug_format_is_enforced_by_the_database(slug):
    category = CategoryFactory()
    from apps.catalogue.models import Category

    _integrity(lambda: Category.objects.filter(pk=category.pk).update(slug=slug))


def test_slugs_are_unique():
    ProductFactory(slug="sukuma")
    _integrity(lambda: ProductFactory(slug="sukuma"))


def test_category_with_products_cannot_be_deleted():
    product = ProductFactory()
    from django.db.models import ProtectedError

    with pytest.raises(ProtectedError):
        product.category.delete()


def test_product_requires_names_and_unit_in_the_database():
    product = ProductFactory()
    _integrity(lambda: Product.objects.filter(pk=product.pk).update(name_en=""))
    _integrity(lambda: Product.objects.filter(pk=product.pk).update(unit_label=""))


def test_image_alt_text_is_required_in_the_database():
    image = ProductImageFactory()
    from apps.catalogue.models import ProductImage

    _integrity(lambda: ProductImage.objects.filter(pk=image.pk).update(alt_text=""))


def test_image_dimensions_are_recorded_and_name_is_random():
    image = ProductImageFactory()
    assert (image.width, image.height) == (40, 30)
    assert image.image.name.startswith("products/")
    assert "test" not in image.image.name
    image.image.delete(save=False)


def test_upload_path_ignores_the_uploaded_name_and_odd_extensions():
    assert product_image_path(None, "../../etc/passwd").startswith("products/")
    assert product_image_path(None, "../../etc/passwd").count("/") == 1
    assert not product_image_path(None, "x.php").endswith(".php")
    assert product_image_path(None, "Photo.JPG").endswith(".jpg")


def _png(width=10, height=10, fmt="PNG") -> SimpleUploadedFile:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), "green").save(buffer, format=fmt)
    return SimpleUploadedFile(f"x.{fmt.lower()}", buffer.getvalue())


def test_valid_images_pass():
    validate_image_file(_png())
    validate_image_file(_png(fmt="WEBP"))
    validate_image_file(_png(fmt="JPEG"))


def test_non_images_and_other_formats_are_refused():
    with pytest.raises(ValidationError):
        validate_image_file(SimpleUploadedFile("x.png", b"<?php echo 1; ?>"))
    with pytest.raises(ValidationError):
        validate_image_file(_png(fmt="GIF"))


def test_oversized_files_are_refused():
    big = SimpleUploadedFile("x.png", b"0" * (MAX_IMAGE_BYTES + 1))
    with pytest.raises(ValidationError, match="5 MB"):
        validate_image_file(big)


def test_too_many_pixels_is_refused(monkeypatch):
    from apps.catalogue import images

    monkeypatch.setattr(images, "MAX_IMAGE_PIXELS", 50)
    with pytest.raises(ValidationError, match="megapixels"):
        validate_image_file(_png(10, 10))


def test_meal_kit_image_needs_alt_text():
    kit = MealKitFactory()
    _integrity(lambda: MealKit.objects.filter(pk=kit.pk).update(image="meal-kits/x.png"))
    kit.image = "meal-kits/x.png"
    with pytest.raises(ValidationError) as exc:
        kit.clean()
    assert "image_alt_text" in exc.value.message_dict


def test_meal_kit_items_are_unique_per_product_and_positive():
    item = MealKitItemFactory()
    _integrity(lambda: MealKitItemFactory(meal_kit=item.meal_kit, product=item.product))
    from apps.catalogue.models import MealKitItem

    _integrity(lambda: MealKitItem.objects.filter(pk=item.pk).update(quantity=0))


def test_product_in_a_kit_cannot_be_deleted():
    from django.db.models import ProtectedError

    item = MealKitItemFactory()
    with pytest.raises(ProtectedError):
        item.product.delete()


def test_str_values():
    product = ProductFactory(name_en="Tomatoes")
    assert str(product) == "Tomatoes"
    assert str(product.category).startswith("Category")
    assert str(MealKitItemFactory(quantity=2, product=product)) == "2 × Tomatoes"

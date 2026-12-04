"""Editing a product that already has an image, in Django admin.

Phase 4 integration review BSEC-1: the image validator read the stored file
after Django had closed it, so every save of a product with an image (a price
change, a text change, deleting the photo) failed with HTTP 500. No earlier
test saved such a product: they all posted no image rows.
"""

import io

import pytest
from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from apps.catalogue.models import Product, ProductImage
from apps.catalogue.tests.factories import CategoryFactory, ProductFactory

pytestmark = pytest.mark.django_db

ADMIN = "/" + settings.ADMIN_URL


@pytest.fixture
def staff(admin_login, staff_user):
    return admin_login(staff_user)


def _jpeg(colour=(200, 40, 40)) -> SimpleUploadedFile:
    buffer = io.BytesIO()
    Image.new("RGB", (64, 48), colour).save(buffer, format="JPEG")
    return SimpleUploadedFile("photo.jpg", buffer.getvalue(), content_type="image/jpeg")


def _form(product: Product, image: ProductImage, **changes) -> dict:
    data = {
        "name_en": product.name_en,
        "name_sw": product.name_sw,
        "category": product.category_id,
        "is_active": "on",
        "price_kes": str(product.price_kes),
        "compare_at_price_kes": "",
        "unit_label": product.unit_label,
        "sort_order": "0",
        "images-TOTAL_FORMS": "1",
        "images-INITIAL_FORMS": "1",
        "images-0-id": str(image.pk),
        "images-0-product": str(product.pk),
        "images-0-alt_text": image.alt_text,
        "images-0-sort_order": "0",
    }
    data.update(changes)
    return data


@pytest.fixture
def product_with_image():
    product = ProductFactory(category=CategoryFactory(), price_kes=100, compare_at_price_kes=None)
    image = ProductImage.objects.create(product=product, alt_text="A red tomato", image=_jpeg())
    return product, image


def _url(product: Product) -> str:
    return f"{ADMIN}catalogue/product/{product.pk}/change/"


def test_price_of_a_product_with_an_image_can_be_changed(staff, product_with_image):
    product, image = product_with_image
    stored = image.image.name
    response = staff.post(_url(product), _form(product, image, price_kes="90"))
    assert response.status_code == 302
    product.refresh_from_db()
    image.refresh_from_db()
    assert product.price_kes == 90
    assert image.image.name == stored  # the photo is untouched
    assert image.image.storage.exists(stored)


def test_saving_a_product_with_an_image_unchanged_works(staff, product_with_image):
    product, image = product_with_image
    assert staff.post(_url(product), _form(product, image)).status_code == 302


def test_image_alt_text_can_be_changed_without_re_uploading(staff, product_with_image):
    product, image = product_with_image
    response = staff.post(
        _url(product), _form(product, image, **{"images-0-alt_text": "Ripe tomatoes"})
    )
    assert response.status_code == 302
    image.refresh_from_db()
    assert image.alt_text == "Ripe tomatoes"


def test_image_of_a_product_can_be_deleted(
    staff, product_with_image, django_capture_on_commit_callbacks
):
    product, image = product_with_image
    stored = image.image.name
    storage = image.image.storage
    with django_capture_on_commit_callbacks(execute=True):
        response = staff.post(_url(product), _form(product, image, **{"images-0-DELETE": "on"}))
    assert response.status_code == 302
    assert not ProductImage.objects.filter(pk=image.pk).exists()
    assert not storage.exists(stored)


def test_image_of_a_product_can_still_be_replaced(staff, product_with_image):
    product, image = product_with_image
    response = staff.post(
        _url(product), _form(product, image, **{"images-0-image": _jpeg((10, 120, 10))})
    )
    assert response.status_code == 302
    image.refresh_from_db()
    assert image.width == 64


def test_a_new_upload_is_still_validated(staff, product_with_image):
    product, image = product_with_image
    bad = SimpleUploadedFile("photo.jpg", b"not an image", content_type="image/jpeg")
    response = staff.post(_url(product), _form(product, image, **{"images-0-image": bad}))
    assert response.status_code == 200  # the form is shown again with an error
    assert response.context["inline_admin_formsets"][0].formset.errors[0]["image"]

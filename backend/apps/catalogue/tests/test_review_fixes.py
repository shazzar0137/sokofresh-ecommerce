"""Tests added for the Phase 4 independent-review findings (see PHASE_4_BACKEND_REVIEW.md)."""

import io
import threading

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, OperationalError, connections, transaction
from PIL import Image

from apps.catalogue.models import MealKit, Product, ProductImage, Source
from apps.catalogue.tests.factories import (
    CategoryFactory,
    DeliveryZoneFactory,
    MealKitFactory,
    ProductFactory,
    ProductImageFactory,
    SourceFactory,
)
from apps.core.models import RateLimitCounter
from apps.inventory.models import StockLevel
from apps.store.models import StoreSettings

pytestmark = pytest.mark.django_db
API = "/api/v1"


def _integrity(fn):
    with pytest.raises(IntegrityError), transaction.atomic():
        fn()


# --- SEC-4: uploads are re-encoded --------------------------------------------------


def _png_with_trailer() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (12, 9), "green").save(buffer, format="PNG")
    return buffer.getvalue() + b"<html><script>alert(document.domain)</script></html>"


def _jpeg_with_gps() -> bytes:
    image = Image.new("RGB", (12, 9), "red")
    exif = Image.Exif()
    exif[0x8825] = {1: "S", 2: (1.0, 17.0, 0.0)}  # GPS IFD
    exif[0x010F] = "PhoneMaker"
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue()


def test_appended_script_bytes_are_not_stored():
    image = ProductImage(
        product=ProductFactory(),
        alt_text="x",
        image=SimpleUploadedFile("p.png", _png_with_trailer()),
    )
    image.save()
    image.image.open()
    stored = image.image.read()
    assert b"<script>" not in stored and stored.startswith(b"\x89PNG")
    assert (image.width, image.height) == (12, 9)


def test_exif_metadata_such_as_gps_is_removed():
    raw = _jpeg_with_gps()
    with Image.open(io.BytesIO(raw)) as original:
        assert original.getexif()  # the test file really has metadata
    image = ProductImage(
        product=ProductFactory(), alt_text="x", image=SimpleUploadedFile("p.jpg", raw)
    )
    image.save()
    image.image.open()
    with Image.open(image.image) as stored:
        assert not stored.getexif()
        assert stored.format == "JPEG"


@pytest.mark.django_db(transaction=True)
def test_deleted_image_file_is_removed_after_commit():
    image = ProductImageFactory()
    storage, name = image.image.storage, image.image.name
    image.delete()
    assert not storage.exists(name)


# --- DB-4 / SEC-9: new database rules ------------------------------------------------


@pytest.mark.parametrize(
    ("model_fn", "fields"),
    [
        (lambda: ProductFactory(), {"tile_tone": "bogus"}),
        (lambda: MealKitFactory(), {"tile_tone": "bogus"}),
        (lambda: SourceFactory(), {"kind": "pirate"}),
        (lambda: ProductFactory(), {"name_en": "   "}),
        (lambda: CategoryFactory(), {"name_sw": " "}),
    ],
)
def test_database_rejects_invalid_choices_and_blank_names(model_fn, fields):
    obj = model_fn()
    _integrity(lambda: type(obj).objects.filter(pk=obj.pk).update(**fields))


def test_store_announcement_on_without_text_is_refused_by_the_database():
    row = StoreSettings.load()
    _integrity(
        lambda: StoreSettings.objects.filter(pk=row.pk).update(
            announcement_is_active=True, announcement_text="  "
        )
    )


def test_low_stock_thresholds_are_capped_at_50():
    row = StoreSettings.load()
    _integrity(lambda: StoreSettings.objects.filter(pk=row.pk).update(low_stock_threshold=51))
    level = ProductFactory().stock_level
    _integrity(lambda: StockLevel.objects.filter(pk=level.pk).update(low_stock_threshold=51))
    StockLevel.objects.filter(pk=level.pk).update(low_stock_threshold=50)


# --- SEC-8 / ARC-11: store settings never written by public reads -----------------------


def test_settings_row_exists_after_migrate():
    assert StoreSettings.objects.count() == 1


def test_public_settings_read_never_creates_a_row(client):
    StoreSettings.objects.all().delete()
    body = client.get(f"{API}/store-settings").json()
    assert body["store_name"] == "SokoFresh"
    assert StoreSettings.objects.count() == 0


# --- API-2: no public caching of a response that sets a cookie ---------------------------


def test_response_setting_a_cookie_is_not_publicly_cacheable(client):
    client.cookies["csrftoken"] = "x"  # malformed: Django issues a new token
    client.cookies["sessionid"] = "abc"
    response = client.get(f"{API}/products")
    assert response.status_code == 200
    assert response.cookies, "the malformed token should make Django set a new one"
    assert response["Cache-Control"] == "private, no-store"


def test_middleware_rewrites_public_responses_with_cookies(rf):
    from django.http import HttpResponse

    from apps.core.middleware import NoPublicCacheWithCookiesMiddleware

    def view(request):
        response = HttpResponse("x")
        response["Cache-Control"] = "public, max-age=30"
        response.set_cookie("csrftoken", "new")
        return response

    assert NoPublicCacheWithCookiesMiddleware(view)(rf.get("/"))["Cache-Control"] == (
        "private, no-store"
    )

    def clean(request):
        response = HttpResponse("x")
        response["Cache-Control"] = "public, max-age=30"
        return response

    assert NoPublicCacheWithCookiesMiddleware(clean)(rf.get("/"))["Cache-Control"] == (
        "public, max-age=30"
    )


# --- API-11: database outage --------------------------------------------------------------


def test_database_outage_is_a_503_with_retry_after(client, monkeypatch):
    from apps.catalogue import selectors

    def broken():
        raise OperationalError("remaining connection slots are reserved")

    monkeypatch.setattr(selectors, "active_categories", broken)
    response = client.get(f"{API}/categories")
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"
    assert response["Retry-After"] == "5"
    assert "slots" not in response.content.decode()


# --- SEC-1 / PERF-3: atomic rate limit -------------------------------------------------------


def _lower_rate(monkeypatch, rate):
    from rest_framework.throttling import SimpleRateThrottle

    monkeypatch.setattr(
        SimpleRateThrottle,
        "THROTTLE_RATES",
        {**SimpleRateThrottle.THROTTLE_RATES, "catalogue": rate},
    )


def test_rate_limit_is_per_ip(client, monkeypatch):
    _lower_rate(monkeypatch, "2/min")
    assert [client.get(f"{API}/categories").status_code for _ in range(3)] == [200, 200, 429]
    assert client.get(f"{API}/categories", REMOTE_ADDR="10.0.0.2").status_code == 200
    response = client.get(f"{API}/categories")
    assert 1 <= int(response["Retry-After"]) <= 60


def test_rate_limit_uses_one_counter_row_per_ip_and_window(client, monkeypatch):
    _lower_rate(monkeypatch, "100/min")
    for _ in range(5):
        client.get(f"{API}/categories")
    (counter,) = RateLimitCounter.objects.all()
    assert counter.count == 5 and counter.key == "catalogue:127.0.0.1"


@pytest.mark.django_db(transaction=True)
def test_rate_limit_holds_under_parallel_requests(monkeypatch):
    """SEC-1: with DRF's cache throttle 16 parallel clients got ~7x the limit."""
    from django.test import Client

    _lower_rate(monkeypatch, "20/min")
    results, errors = [], []
    barrier = threading.Barrier(8)

    def worker():
        try:
            barrier.wait(timeout=10)
            client = Client()
            for _ in range(5):
                results.append(client.get(f"{API}/categories").status_code)
        except Exception as exc:  # noqa: BLE001 - reported below
            errors.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not errors, errors
    assert not any(t.is_alive() for t in threads)
    assert len(results) == 40
    # A minute boundary during the test could allow one more window's worth.
    assert results.count(200) in (20, 40) and results.count(200) + results.count(429) == 40
    assert results.count(200) == 20 or RateLimitCounter.objects.count() == 2


# --- API-1 / API-6: contract quality -------------------------------------------------------


def _schema():
    import yaml

    from conftest import REPO_DIR

    return yaml.safe_load((REPO_DIR / "shared" / "contracts" / "openapi.yaml").read_text())


@pytest.mark.parametrize(
    "name",
    [
        "Category",
        "ProductSummary",
        "ProductDetail",
        "MealKit",
        "MealKitItem",
        "StoreSettings",
        "DeliveryZone",
        "SourceSummary",
        "SourceDetail",
        "PaginatedProductSummaryList",
    ],
)
def test_every_response_field_is_required(name):
    schema = _schema()["components"]["schemas"][name]
    assert set(schema["required"]) == set(schema["properties"]), name


def test_staff_wording_is_not_in_the_public_contract():
    text = (__import__("conftest").REPO_DIR / "shared/contracts/openapi.yaml").read_text()
    for staff_words in ("Do not change it once live", "Was-price", "Fast zones only", "2147483647"):
        assert staff_words not in text


# --- QA-11: hidden source on the detail endpoint ---------------------------------------------


def test_inactive_source_is_hidden_on_detail(client):
    product = ProductFactory(source=SourceFactory(is_active=False))
    assert client.get(f"{API}/products/{product.slug}").json()["source"] is None


# --- QA-10: was-price boundary ----------------------------------------------------------------


def test_was_price_equal_to_price_is_a_validation_error():
    from django.core.exceptions import ValidationError

    product = ProductFactory.build(price_kes=100, compare_at_price_kes=100)
    with pytest.raises(ValidationError) as exc:
        product.full_clean(exclude=["category"])
    assert "compare_at_price_kes" in exc.value.message_dict


# --- Delivery zones read-only of slots ETA via API ----------------------------------------------


def test_zone_eta_is_null_for_slot_zones(client):
    DeliveryZoneFactory(mode="slots")
    zone = client.get(f"{API}/delivery-zones").json()[0]
    assert zone["eta_min_minutes"] is None and zone["eta_max_minutes"] is None


def test_meal_kit_count_unaffected_by_kits_with_many_items(client):
    kit = MealKitFactory()
    from apps.catalogue.tests.factories import MealKitItemFactory

    for _ in range(3):
        MealKitItemFactory(meal_kit=kit)
    assert client.get(f"{API}/meal-kits").json()["count"] == 1
    assert MealKit.objects.count() == 1 and Product.objects.count() == 3
    assert Source.objects.count() == 0


# --- Re-review RR-1 .. RR-7 ---------------------------------------------------------------


def _jpeg(**save_kwargs) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (40, 30), "blue").save(buffer, format="JPEG", **save_kwargs)
    return buffer.getvalue()


def test_truncated_image_is_a_validation_error_not_a_crash():
    from django.core.exceptions import ValidationError

    from apps.catalogue.images import reencode_image, validate_image_file

    cut = SimpleUploadedFile("cut.jpg", _jpeg()[:300])
    with pytest.raises(ValidationError):
        validate_image_file(cut)
    with pytest.raises(ValidationError):
        reencode_image(SimpleUploadedFile("cut.jpg", _jpeg()[:300]))


def test_jpeg_comments_are_removed():
    image = ProductImage(
        product=ProductFactory(),
        alt_text="x",
        image=SimpleUploadedFile("c.jpg", _jpeg(comment=b"<script>x</script>")),
    )
    image.save()
    image.image.open()
    assert b"<script>" not in image.image.read()


@pytest.mark.django_db(transaction=True)
def test_replacing_a_product_photo_deletes_the_old_file():
    image = ProductImageFactory()
    storage, old_name = image.image.storage, image.image.name
    image.image = SimpleUploadedFile("new.jpg", _jpeg())
    image.save()
    assert storage.exists(image.image.name)
    assert not storage.exists(old_name)


# --- Phase 5 carry-overs: BSEC-2 and BSEC-3 (Phase 4 integration review) -------------


def _png_named_jpg():
    import io

    from django.core.files.uploadedfile import SimpleUploadedFile
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (20, 10), (10, 200, 10)).save(buffer, format="PNG")
    return SimpleUploadedFile("photo.jpg", buffer.getvalue(), content_type="image/jpeg")


def test_stored_extension_follows_the_real_format():
    """BSEC-3: a PNG uploaded as "photo.jpg" is stored as .png."""
    from apps.catalogue.models import ProductImage
    from apps.catalogue.tests.factories import ProductFactory

    image = ProductImage(product=ProductFactory(), image=_png_named_jpg(), alt_text="Kale")
    image.save()
    assert image.image.name.endswith(".png")


def _jpeg_with_icc(profile: bytes) -> bytes:
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (16, 16), (1, 2, 3)).save(buffer, format="JPEG", icc_profile=profile)
    return buffer.getvalue()


def test_fake_colour_profile_is_dropped():
    """BSEC-2: bytes posing as a colour profile do not survive re-encoding."""
    import io

    from PIL import Image

    from apps.catalogue.images import reencode_image

    clean = reencode_image(io.BytesIO(_jpeg_with_icc(b"hidden data, not an ICC profile" * 10)))
    with Image.open(io.BytesIO(clean.read())) as image:
        assert "icc_profile" not in image.info


def test_real_colour_profile_is_kept():
    import io

    from PIL import Image, ImageCms

    from apps.catalogue.images import reencode_image

    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    clean = reencode_image(io.BytesIO(_jpeg_with_icc(srgb)))
    with Image.open(io.BytesIO(clean.read())) as image:
        assert image.info.get("icc_profile") == srgb


def test_oversized_colour_profile_is_dropped():
    import io

    from PIL import Image, ImageCms

    from apps.catalogue import images

    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    assert images._valid_icc_profile(srgb) == srgb
    assert images._valid_icc_profile(srgb + b"\0" * images.MAX_ICC_PROFILE_BYTES) is None
    clean = images.reencode_image(io.BytesIO(_jpeg_with_icc(b"x" * 70_000)))
    with Image.open(io.BytesIO(clean.read())) as image:
        assert "icc_profile" not in image.info

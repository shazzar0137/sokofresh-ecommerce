"""Rules for uploaded product and meal-kit images.

Staff upload images in Django admin. Each file is checked before it is stored:
allowed type (by content, not only by name), size and pixel count. Then it is
**re-encoded** by Pillow: only the picture is kept, so extra bytes hidden after
the image (e.g. HTML or script, review SEC-4) and metadata such as phone GPS
location (EXIF) are never published. Stored file names are random, so an
uploaded name is never used in a path or a URL.
"""

import io
import uuid
from pathlib import PurePosixPath

from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile
from django.core.validators import FileExtensionValidator
from PIL import Image, ImageCms, ImageOps

MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_IMAGE_PIXELS = 25_000_000  # e.g. 5000 x 5000; larger is refused (decompression bombs)
ALLOWED_EXTENSIONS = ("jpg", "jpeg", "png", "webp")
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}

validate_image_extension = FileExtensionValidator(allowed_extensions=ALLOWED_EXTENSIONS)


def validate_image_file(file) -> None:
    """Refuse files that are too large, too many pixels, or not JPEG/PNG/WebP.

    Only new uploads are checked. A file already in storage was checked when it
    was uploaded; Django has closed it by the time model validation runs, so
    reading it again failed every save of a product with a photo (Phase 4
    integration review BSEC-1).
    """
    if getattr(file, "_committed", False):
        return
    if file.size is not None and file.size > MAX_IMAGE_BYTES:
        raise ValidationError("Images must be 5 MB or smaller.", code="image_too_large")
    position = file.tell() if hasattr(file, "tell") else None
    try:
        file.seek(0)
        with Image.open(file) as image:
            width, height = image.size
            image_format = image.format
            if width * height <= MAX_IMAGE_PIXELS:
                image.load()  # decode fully: a cut-off file fails here, not on save (RR-1)
    except (OSError, Image.DecompressionBombError, ValueError, SyntaxError) as exc:
        raise ValidationError(
            "Upload a valid JPEG, PNG or WebP image.", code="invalid_image"
        ) from exc
    finally:
        if position is not None:
            file.seek(position)
    if image_format not in ALLOWED_FORMATS:
        raise ValidationError("Upload a JPEG, PNG or WebP image.", code="invalid_image_type")
    if width * height > MAX_IMAGE_PIXELS:
        raise ValidationError("Images must be at most 25 megapixels.", code="image_too_big")


def _random_name(folder: str, filename: str) -> str:
    extension = PurePosixPath(filename).suffix.lower()
    if extension.lstrip(".") not in ALLOWED_EXTENSIONS:
        extension = ""
    return f"{folder}/{uuid.uuid4().hex}{extension}"


def product_image_path(instance, filename: str) -> str:
    return _random_name("products", filename)


def meal_kit_image_path(instance, filename: str) -> str:
    return _random_name("meal-kits", filename)


# BSEC-3: the stored file's extension follows the detected format, never the
# uploaded file name (a PNG named "photo.jpg" is stored as .png).
_EXTENSIONS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}
# BSEC-2: a colour profile is kept only if it is a real ICC profile of normal
# size; otherwise it is dropped (it could carry arbitrary hidden bytes).
MAX_ICC_PROFILE_BYTES = 64 * 1024


def _valid_icc_profile(data) -> bytes | None:
    if not isinstance(data, bytes) or not data or len(data) > MAX_ICC_PROFILE_BYTES:
        return None
    try:
        ImageCms.ImageCmsProfile(io.BytesIO(data))
    except (OSError, TypeError, ValueError, ImageCms.PyCMSError):
        return None
    return data


_SAVE_OPTIONS = {
    "JPEG": {"format": "JPEG", "quality": 85, "optimize": True},
    "PNG": {"format": "PNG", "optimize": True},
    "WEBP": {"format": "WEBP", "quality": 85},
}


def reencode_image(file) -> ContentFile:
    """A clean copy of the image: same format, upright, no metadata or extra bytes.

    The returned file's ``name`` is ``image.<ext>`` for the detected format.
    """
    file.seek(0)
    try:
        opened = Image.open(file)
    except (OSError, ValueError, SyntaxError) as exc:
        raise ValidationError(
            "Upload a valid JPEG, PNG or WebP image.", code="invalid_image"
        ) from exc
    with opened as image:
        image_format = image.format
        if image_format not in ALLOWED_FORMATS:
            raise ValidationError("Upload a JPEG, PNG or WebP image.", code="invalid_image_type")
        try:
            clean = ImageOps.exif_transpose(image)
            if image_format == "JPEG" and clean.mode not in ("RGB", "L"):
                clean = clean.convert("RGB")
            icc_profile = _valid_icc_profile(image.info.get("icc_profile"))
            # Drop everything Pillow would copy (comments, XMP, EXIF); keep only
            # the colour profile so phone photos keep their colours (RR-5).
            clean.info = {}
            options = dict(_SAVE_OPTIONS[image_format])
            if icc_profile:
                options["icc_profile"] = icc_profile
            buffer = io.BytesIO()
            clean.save(buffer, **options)
        except (OSError, ValueError, SyntaxError) as exc:
            raise ValidationError(
                "Upload a valid JPEG, PNG or WebP image.", code="invalid_image"
            ) from exc
    return ContentFile(buffer.getvalue(), name=f"image.{_EXTENSIONS[image_format]}")


def store_clean_copy(field_file) -> None:
    """Re-encode a newly uploaded file before the model row is saved."""
    if field_file and not getattr(field_file, "_committed", True):
        clean = reencode_image(field_file)
        # upload_to gives a random name; the extension comes from clean.name.
        field_file.save(clean.name, clean, save=False)
        # Width/height fields (if any) describe the stored copy.
        field_file.field.update_dimension_fields(field_file.instance, force=True)

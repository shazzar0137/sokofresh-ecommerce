"""Rules for uploaded product and meal-kit images.

Staff upload images in Django admin. Each file is checked before it is stored:
allowed type (by content, not only by name), size and pixel count. Stored file
names are random, so an uploaded name is never used in a path or a URL.
"""

import uuid
from pathlib import PurePosixPath

from django.core.exceptions import ValidationError
from django.core.validators import FileExtensionValidator
from PIL import Image

MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_IMAGE_PIXELS = 25_000_000  # e.g. 5000 x 5000; larger is refused (decompression bombs)
ALLOWED_EXTENSIONS = ("jpg", "jpeg", "png", "webp")
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}

validate_image_extension = FileExtensionValidator(allowed_extensions=ALLOWED_EXTENSIONS)


def validate_image_file(file) -> None:
    """Refuse files that are too large, too many pixels, or not JPEG/PNG/WebP."""
    if file.size is not None and file.size > MAX_IMAGE_BYTES:
        raise ValidationError("Images must be 5 MB or smaller.", code="image_too_large")
    position = file.tell() if hasattr(file, "tell") else None
    try:
        file.seek(0)
        with Image.open(file) as image:
            width, height = image.size
            image_format = image.format
    except (OSError, Image.DecompressionBombError, ValueError) as exc:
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

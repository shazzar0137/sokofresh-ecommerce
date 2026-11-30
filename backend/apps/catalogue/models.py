"""Catalogue: categories, farms/suppliers, products, images and meal kits.

Domain model: backend analysis §2.2 (approved, B-1). Money is whole Kenyan
shillings in integer columns (names ending ``_kes``). Public URLs use slugs,
never database ids. Database CHECK constraints are the safety net for rules
that the admin forms also check.
"""

from django.contrib.postgres.indexes import GinIndex, OpClass
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Upper

from apps.core.models import SLUG_REGEX, TimeStampedModel, slug_validator  # noqa: F401

from .images import (
    meal_kit_image_path,
    product_image_path,
    store_clean_copy,
    validate_image_extension,
    validate_image_file,
)


def _slug_field(**kwargs) -> models.SlugField:
    return models.SlugField(
        max_length=80,
        unique=True,
        validators=[slug_validator],
        help_text="Web-address name. Do not change it once live: links would break.",
        **kwargs,
    )


def _not_blank(field: str) -> Q:
    """Not empty and not only spaces (CHECK-friendly)."""
    return ~Q(**{f"{field}__regex": r"^\s*$"})


def _slug_check(model: str) -> models.CheckConstraint:
    return models.CheckConstraint(
        condition=Q(slug__regex=SLUG_REGEX), name=f"catalogue_{model}_slug_format"
    )


class Category(TimeStampedModel):
    """A storefront category tab (FR-01). The list is data, not code (D-018)."""

    slug = _slug_field()
    name_en = models.CharField("English name", max_length=80)
    name_sw = models.CharField("Swahili name", max_length=80)
    sort_order = models.PositiveSmallIntegerField(default=0, help_text="Lower numbers first.")
    is_active = models.BooleanField(default=True, help_text="Untick to hide the tab.")

    class Meta:
        verbose_name_plural = "categories"
        ordering = ("sort_order", "name_en")
        constraints = [
            _slug_check("category"),
            models.CheckConstraint(
                condition=_not_blank("name_en") & _not_blank("name_sw"),
                name="catalogue_category_names_set",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.name_en} ({self.name_sw})"


class Source(TimeStampedModel):
    """A farm or supplier (FR-06, FR-07). Contact fields are for staff only."""

    class Kind(models.TextChoices):
        FARM = "farm", "Farm"
        SUPPLIER = "supplier", "Supplier"

    slug = _slug_field()
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.FARM)
    name = models.CharField(max_length=120)
    county = models.CharField(max_length=60, blank=True)
    location = models.CharField(
        max_length=120, blank=True, help_text="Town or area shown to customers, e.g. Kinangop."
    )
    story = models.TextField(blank=True, help_text="Short public profile.")
    # Staff only: never returned by the API.
    contact_name = models.CharField(max_length=120, blank=True)
    contact_phone = models.CharField(max_length=20, blank=True)
    contact_notes = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name",)
        constraints = [
            _slug_check("source"),
            models.CheckConstraint(condition=_not_blank("name"), name="catalogue_source_name_set"),
            models.CheckConstraint(
                condition=Q(kind__in=["farm", "supplier"]), name="catalogue_source_kind_valid"
            ),
        ]

    def __str__(self) -> str:
        return self.name


# Pastel tile colours from the design (frontend TILE_TONES in
# frontend/src/components/products/product-card.tsx).
class TileTone(models.TextChoices):
    GREEN = "green", "Green"
    ROSE = "rose", "Rose"
    LILAC = "lilac", "Lilac"
    LIME = "lime", "Lime"
    MANGO = "mango", "Mango"
    AVOCADO = "avocado", "Avocado"
    LEMON = "lemon", "Lemon"
    MAIZE = "maize", "Maize"
    RICE = "rice", "Rice"
    WHEAT = "wheat", "Wheat"
    SKY = "sky", "Sky"
    SHELL = "shell", "Shell"
    LAKE = "lake", "Lake"
    PEACH = "peach", "Peach"
    MINT = "mint", "Mint"


class Product(TimeStampedModel):
    """A product for sale (FR-02 to FR-05). Stock is in the inventory app."""

    slug = _slug_field()
    name_en = models.CharField("English name", max_length=120)
    name_sw = models.CharField("Swahili name", max_length=120, blank=True)
    description_en = models.TextField("English description", blank=True)
    description_sw = models.TextField("Swahili description", blank=True)
    # No separate index: product_shop_idx starts with category_id (DB-6).
    category = models.ForeignKey(
        Category, on_delete=models.PROTECT, related_name="products", db_index=False
    )
    source = models.ForeignKey(
        Source,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="products",
        help_text="Farm or supplier profile, if there is one.",
    )
    origin_label = models.CharField(
        max_length=80, blank=True, help_text='Where it comes from, shown as "from Kinangop".'
    )
    unit_label = models.CharField(max_length=40, help_text='e.g. "1kg", "bunch", "tray of 30".')
    price_kes = models.PositiveIntegerField(
        "price (KES)", validators=[MinValueValidator(1)], help_text="Whole shillings."
    )
    compare_at_price_kes = models.PositiveIntegerField(
        "was-price (KES)",
        null=True,
        blank=True,
        help_text="Optional earlier price, shown crossed out. Must be higher than the price.",
    )
    tile_tone = models.CharField(
        max_length=10, choices=TileTone.choices, blank=True, help_text="Card background colour."
    )
    sort_order = models.PositiveSmallIntegerField(default=0, help_text="Lower numbers first.")
    is_active = models.BooleanField(default=True, help_text="Untick to hide from the shop.")
    is_demo = models.BooleanField(
        default=False,
        editable=False,
        help_text="Created by the demo seed command; not real business data.",
    )

    class Meta:
        ordering = ("sort_order", "name_en")
        indexes = [
            models.Index(fields=["category", "is_active", "sort_order"], name="product_shop_idx"),
            # Typo-tolerant search on both names (FR-05, ADR-0003 pg_trgm): the plain
            # indexes serve the word-similarity operator (<%), the UPPER() ones serve
            # icontains (UPPER(name) LIKE UPPER('%q%')). See selectors.py.
            GinIndex(fields=["name_en"], opclasses=["gin_trgm_ops"], name="product_name_en_trgm"),
            GinIndex(fields=["name_sw"], opclasses=["gin_trgm_ops"], name="product_name_sw_trgm"),
            GinIndex(
                OpClass(Upper("name_en"), name="gin_trgm_ops"), name="product_name_en_upper_trgm"
            ),
            GinIndex(
                OpClass(Upper("name_sw"), name="gin_trgm_ops"), name="product_name_sw_upper_trgm"
            ),
        ]
        constraints = [
            _slug_check("product"),
            models.CheckConstraint(
                condition=Q(price_kes__gt=0), name="catalogue_product_price_gt_0"
            ),
            models.CheckConstraint(
                condition=Q(compare_at_price_kes__isnull=True)
                | Q(compare_at_price_kes__gt=F("price_kes")),
                name="catalogue_product_was_price_above_price",
            ),
            models.CheckConstraint(
                condition=_not_blank("name_en") & _not_blank("unit_label"),
                name="catalogue_product_names_set",
            ),
            models.CheckConstraint(
                condition=Q(tile_tone__in=["", *TileTone.values]),
                name="catalogue_product_tile_tone_valid",
            ),
        ]

    def __str__(self) -> str:
        return self.name_en

    @property
    def discount_percent(self) -> int | None:
        """Whole-number saving, rounded down so it is never overstated (FR-03)."""
        return discount_percent(self.price_kes, self.compare_at_price_kes)

    def clean(self) -> None:
        from django.core.exceptions import ValidationError

        super().clean()
        if (
            self.compare_at_price_kes is not None
            and self.price_kes is not None
            and self.compare_at_price_kes <= self.price_kes
        ):
            raise ValidationError(
                {"compare_at_price_kes": "The was-price must be higher than the price."}
            )


def discount_percent(price_kes: int | None, compare_at_kes: int | None) -> int | None:
    if not price_kes or not compare_at_kes or compare_at_kes <= price_kes:
        return None
    return (compare_at_kes - price_kes) * 100 // compare_at_kes


class ProductImage(TimeStampedModel):
    """A product photo. Alt text is required (WCAG 2.2 AA, NFR-08)."""

    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="images")
    image = models.ImageField(
        upload_to=product_image_path,
        width_field="width",
        height_field="height",
        validators=[validate_image_extension, validate_image_file],
        help_text="JPEG, PNG or WebP, at most 5 MB.",
    )
    width = models.PositiveIntegerField(editable=False, null=True)
    height = models.PositiveIntegerField(editable=False, null=True)
    alt_text = models.CharField(
        max_length=200, help_text='Describe the photo, e.g. "A bunch of fresh sukuma wiki".'
    )
    sort_order = models.PositiveSmallIntegerField(
        default=0, help_text="The first image is the main one."
    )

    class Meta:
        ordering = ("sort_order", "id")
        constraints = [
            models.CheckConstraint(
                condition=~Q(alt_text=""), name="catalogue_productimage_alt_set"
            ),
        ]

    def __str__(self) -> str:
        return self.alt_text

    def save(self, *args, **kwargs) -> None:
        store_clean_copy(self.image)
        super().save(*args, **kwargs)


class MealKit(TimeStampedModel):
    """A bundle of products at one kit price (FR-10, FR-11)."""

    slug = _slug_field()
    name_en = models.CharField("English name", max_length=120)
    name_sw = models.CharField("Swahili name", max_length=120, blank=True)
    description_en = models.TextField("English description", blank=True)
    description_sw = models.TextField("Swahili description", blank=True)
    price_kes = models.PositiveIntegerField(
        "kit price (KES)", validators=[MinValueValidator(1)], help_text="Whole shillings."
    )
    image = models.ImageField(
        upload_to=meal_kit_image_path,
        blank=True,
        validators=[validate_image_extension, validate_image_file],
        help_text="Optional. JPEG, PNG or WebP, at most 5 MB.",
    )
    image_alt_text = models.CharField(max_length=200, blank=True)
    tile_tone = models.CharField(max_length=10, choices=TileTone.choices, blank=True)
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=False, editable=False)

    class Meta:
        ordering = ("sort_order", "name_en")
        constraints = [
            _slug_check("mealkit"),
            models.CheckConstraint(
                condition=Q(price_kes__gt=0), name="catalogue_mealkit_price_gt_0"
            ),
            models.CheckConstraint(
                condition=_not_blank("name_en"), name="catalogue_mealkit_name_set"
            ),
            models.CheckConstraint(
                condition=Q(tile_tone__in=["", *TileTone.values]),
                name="catalogue_mealkit_tile_tone_valid",
            ),
            # An image needs alt text (WCAG).
            models.CheckConstraint(
                condition=Q(image="") | _not_blank("image_alt_text"),
                name="catalogue_mealkit_image_has_alt",
            ),
        ]

    def __str__(self) -> str:
        return self.name_en

    def clean(self) -> None:
        from django.core.exceptions import ValidationError

        super().clean()
        if self.image and not self.image_alt_text.strip():
            raise ValidationError({"image_alt_text": "Describe the image for screen readers."})

    def save(self, *args, **kwargs) -> None:
        store_clean_copy(self.image)
        super().save(*args, **kwargs)


class MealKitItem(models.Model):
    """One product in a kit, with its quantity."""

    meal_kit = models.ForeignKey(MealKit, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="meal_kit_items")
    quantity = models.PositiveSmallIntegerField(default=1, validators=[MinValueValidator(1)])
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ("sort_order", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["meal_kit", "product"], name="catalogue_mealkititem_unique"
            ),
            models.CheckConstraint(
                condition=Q(quantity__gt=0), name="catalogue_mealkititem_qty_gt_0"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.quantity} × {self.product}"

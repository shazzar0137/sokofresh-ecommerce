"""Public catalogue API shapes (contract: shared/contracts/openapi.yaml).

The backend is the source of truth for prices, discounts and availability:
the storefront displays these values and never calculates them itself.
Staff-only data (supplier contacts, exact stock above the low-stock level,
demo/admin flags other than ``is_demo``) is never included.
"""

from typing import Any

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.core.serializers import PublicModelSerializer
from apps.inventory.services import stock_view

from . import services
from .models import (
    Category,
    MealKit,
    MealKitItem,
    Product,
    ProductImage,
    Source,
    TileTone,
)

STOCK_STATUSES = ("in_stock", "low", "out_of_stock")


def _blank_to_none(value: str) -> str | None:
    return value or None


def _image_url(request, file) -> str | None:
    if not file:
        return None
    url = file.url
    return request.build_absolute_uri(url) if request is not None else url


# --- Query parameters ------------------------------------------------------------


@extend_schema_field(
    {"type": "string", "minLength": 2, "maxLength": 100, "pattern": "^[^\\u0000]*$"}
)
class _SearchField(serializers.CharField):
    """CharField (refuses NUL, trims spaces); the schema documents both (RR-4)."""


class ProductQuerySerializer(serializers.Serializer):
    category = serializers.RegexField(
        # A slug, or empty.
        r"^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$",
        max_length=80,
        required=False,
        allow_blank=True,
        help_text=(
            "Category slug, e.g. `mboga`. Unknown or hidden categories give an empty list; "
            "empty means all categories."
        ),
    )
    q = _SearchField(
        min_length=2,
        max_length=100,
        required=False,
        allow_blank=True,
        trim_whitespace=True,
        help_text=(
            "Search English and Swahili product and category names (2–100 characters after "
            "trimming spaces; empty means no search). Words of 4+ letters tolerate small "
            "spelling differences."
        ),
    )
    ordering = serializers.ChoiceField(
        choices=["featured", "price", "-price", "name"],
        default="featured",
        required=False,
        allow_blank=True,
        help_text=(
            "`featured` (default; best match first when searching), `price`, `-price`, `name`. "
            "Empty means the default."
        ),
    )


# --- Shared pieces -----------------------------------------------------------------


class CategorySerializer(PublicModelSerializer):
    class Meta:
        model = Category
        fields = ("slug", "name_en", "name_sw")
        public_help_texts = {"slug": "URL slug, e.g. `mboga`; use it as the `category` filter."}


class ImageSerializer(serializers.Serializer):
    url = serializers.URLField()
    alt_text = serializers.CharField()
    width = serializers.IntegerField(allow_null=True)
    height = serializers.IntegerField(allow_null=True)


def _image_data(request, image: ProductImage) -> dict[str, Any]:
    return {
        "url": _image_url(request, image.image),
        "alt_text": image.alt_text,
        "width": image.width,
        "height": image.height,
    }


class StockSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=STOCK_STATUSES)
    quantity_left = serializers.IntegerField(
        allow_null=True,
        help_text='Shown only when stock is low ("Only 9 left today"); otherwise null.',
    )


def _stock_data(product: Product, store_threshold: int) -> dict[str, Any]:
    view = stock_view(getattr(product, "stock_level", None), store_threshold)
    if not view.in_stock:
        return {"status": "out_of_stock", "quantity_left": None}
    if view.is_low:
        return {"status": "low", "quantity_left": view.quantity_available}
    return {"status": "in_stock", "quantity_left": None}


class SourceSummarySerializer(PublicModelSerializer):
    class Meta:
        model = Source
        fields = ("slug", "name", "kind")


class SourceDetailSerializer(PublicModelSerializer):
    location = serializers.SerializerMethodField()
    county = serializers.SerializerMethodField()
    story = serializers.SerializerMethodField()

    class Meta:
        model = Source
        fields = ("slug", "name", "kind", "location", "county", "story")

    def get_location(self, obj: Source) -> str | None:
        return _blank_to_none(obj.location)

    def get_county(self, obj: Source) -> str | None:
        return _blank_to_none(obj.county)

    def get_story(self, obj: Source) -> str | None:
        return _blank_to_none(obj.story)


class _StoreThresholdMixin:
    @property
    def store_threshold(self) -> int:
        return self.context.get("store_low_stock_threshold", 0)


# --- Products ----------------------------------------------------------------------


class ProductSummarySerializer(_StoreThresholdMixin, PublicModelSerializer):
    category = CategorySerializer()
    source = serializers.SerializerMethodField()
    discount_percent = serializers.SerializerMethodField(
        help_text="Whole-number saving from the was-price, rounded down; null without one."
    )
    stock = serializers.SerializerMethodField()
    image = serializers.SerializerMethodField(help_text="Main image, or null.")
    name_sw = serializers.SerializerMethodField()
    origin_label = serializers.SerializerMethodField()
    tile_tone = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = (
            "slug",
            "name_en",
            "name_sw",
            "unit_label",
            "origin_label",
            "price_kes",
            "compare_at_price_kes",
            "discount_percent",
            "category",
            "source",
            "stock",
            "image",
            "tile_tone",
            "is_demo",
        )
        public_help_texts = {
            "slug": "URL slug for /products/{slug}.",
            "price_kes": "Price now, whole Kenyan shillings.",
            "compare_at_price_kes": "Earlier price to show crossed out, or null.",
            "is_demo": "Sample data from the demo seed command (not real prices or stock).",
        }

    @extend_schema_field(SourceSummarySerializer(allow_null=True))
    def get_source(self, obj: Product) -> dict | None:
        if obj.source is None or not obj.source.is_active:
            return None
        return SourceSummarySerializer(obj.source).data

    def get_discount_percent(self, obj: Product) -> int | None:
        return obj.discount_percent

    @extend_schema_field(StockSerializer)
    def get_stock(self, obj: Product) -> dict:
        return _stock_data(obj, self.store_threshold)

    @extend_schema_field(ImageSerializer(allow_null=True))
    def get_image(self, obj: Product) -> dict | None:
        images = list(obj.images.all())
        return _image_data(self.context.get("request"), images[0]) if images else None

    def get_name_sw(self, obj: Product) -> str | None:
        return _blank_to_none(obj.name_sw)

    def get_origin_label(self, obj: Product) -> str | None:
        return _blank_to_none(obj.origin_label)

    @extend_schema_field(serializers.ChoiceField(choices=TileTone.choices, allow_null=True))
    def get_tile_tone(self, obj: Product) -> str | None:
        return _blank_to_none(obj.tile_tone)


class ProductDetailSerializer(ProductSummarySerializer):
    source = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()
    description_en = serializers.SerializerMethodField()
    description_sw = serializers.SerializerMethodField()

    class Meta(ProductSummarySerializer.Meta):
        fields = (
            *ProductSummarySerializer.Meta.fields,
            "description_en",
            "description_sw",
            "images",
        )

    @extend_schema_field(SourceDetailSerializer(allow_null=True))
    def get_source(self, obj: Product) -> dict | None:
        if obj.source is None or not obj.source.is_active:
            return None
        return SourceDetailSerializer(obj.source).data

    @extend_schema_field(ImageSerializer(many=True))
    def get_images(self, obj: Product) -> list[dict]:
        request = self.context.get("request")
        return [_image_data(request, image) for image in obj.images.all()]

    def get_description_en(self, obj: Product) -> str | None:
        return _blank_to_none(obj.description_en)

    def get_description_sw(self, obj: Product) -> str | None:
        return _blank_to_none(obj.description_sw)


# --- Meal kits ---------------------------------------------------------------------


class MealKitProductSerializer(PublicModelSerializer):
    name_sw = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = ("slug", "name_en", "name_sw", "unit_label", "price_kes")

    def get_name_sw(self, obj: Product) -> str | None:
        return _blank_to_none(obj.name_sw)


class MealKitItemSerializer(PublicModelSerializer):
    product = MealKitProductSerializer()
    is_available = serializers.SerializerMethodField(
        help_text="The product is on sale and enough is in stock for one kit."
    )

    class Meta:
        model = MealKitItem
        fields = ("product", "quantity", "is_available")

    def get_is_available(self, obj: MealKitItem) -> bool:
        return services.kit_item_available(obj)


class MealKitSerializer(PublicModelSerializer):
    name_sw = serializers.SerializerMethodField()
    description_en = serializers.SerializerMethodField()
    description_sw = serializers.SerializerMethodField()
    separate_total_kes = serializers.SerializerMethodField(
        help_text="What the items cost bought separately, at today's prices."
    )
    saving_kes = serializers.SerializerMethodField(
        help_text="separate_total_kes − price_kes when positive; otherwise null."
    )
    is_available = serializers.SerializerMethodField(
        help_text="Every item is on sale and in stock for at least one kit."
    )
    image = serializers.SerializerMethodField()
    tile_tone = serializers.SerializerMethodField()
    items = serializers.SerializerMethodField()

    class Meta:
        model = MealKit
        fields = (
            "slug",
            "name_en",
            "name_sw",
            "description_en",
            "description_sw",
            "price_kes",
            "separate_total_kes",
            "saving_kes",
            "is_available",
            "image",
            "tile_tone",
            "items",
            "is_demo",
        )
        public_help_texts = {
            "slug": "URL slug for /meal-kits/{slug}.",
            "price_kes": "Kit price, whole Kenyan shillings.",
            "is_demo": "Sample data from the demo seed command (not real prices or stock).",
        }

    def _items(self, obj: MealKit) -> list[MealKitItem]:
        return list(obj.items.all())

    def get_name_sw(self, obj: MealKit) -> str | None:
        return _blank_to_none(obj.name_sw)

    def get_description_en(self, obj: MealKit) -> str | None:
        return _blank_to_none(obj.description_en)

    def get_description_sw(self, obj: MealKit) -> str | None:
        return _blank_to_none(obj.description_sw)

    def get_separate_total_kes(self, obj: MealKit) -> int:
        return services.kit_pricing(obj, self._items(obj)).separate_total_kes

    def get_saving_kes(self, obj: MealKit) -> int | None:
        return services.kit_pricing(obj, self._items(obj)).saving_kes

    def get_is_available(self, obj: MealKit) -> bool:
        return services.kit_available(obj, self._items(obj))

    @extend_schema_field(ImageSerializer(allow_null=True))
    def get_image(self, obj: MealKit) -> dict | None:
        if not obj.image:
            return None
        return {
            "url": _image_url(self.context.get("request"), obj.image),
            "alt_text": obj.image_alt_text,
            "width": None,
            "height": None,
        }

    @extend_schema_field(serializers.ChoiceField(choices=TileTone.choices, allow_null=True))
    def get_tile_tone(self, obj: MealKit) -> str | None:
        return _blank_to_none(obj.tile_tone)

    @extend_schema_field(MealKitItemSerializer(many=True))
    def get_items(self, obj: MealKit) -> list[dict]:
        return MealKitItemSerializer(self._items(obj), many=True, context=self.context).data

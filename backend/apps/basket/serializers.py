"""Basket API shapes (contract: shared/contracts/openapi.yaml, CONTRACTS.md F-21…).

Every amount is computed by the backend from today's prices and stock
(``apps.basket.services.build_view``); the frontend shows them as they are.
Every response field is always present (``null`` when it does not apply).
"""

from typing import Any

from rest_framework import serializers

from apps.catalogue import services as catalogue
from apps.catalogue.models import TileTone
from apps.catalogue.serializers import ImageSerializer, _image_data, _image_url
from apps.core.models import SLUG_REGEX

from .models import MAX_QUANTITY
from .services import BasketView, LineView

# --- Requests -------------------------------------------------------------------------


class AddLineSerializer(serializers.Serializer):
    product = serializers.RegexField(
        SLUG_REGEX, max_length=80, required=False, help_text="Product slug (or `meal_kit`)."
    )
    meal_kit = serializers.RegexField(
        SLUG_REGEX, max_length=80, required=False, help_text="Meal-kit slug (or `product`)."
    )
    quantity = serializers.IntegerField(
        min_value=1,
        max_value=MAX_QUANTITY,
        default=1,
        help_text="How many to add to the basket (added to any quantity already there).",
    )

    def validate(self, attrs):
        if bool(attrs.get("product")) == bool(attrs.get("meal_kit")):
            raise serializers.ValidationError(
                "Send exactly one of `product` and `meal_kit`.", code="one_item_required"
            )
        return attrs


class UpdateLineSerializer(serializers.Serializer):
    quantity = serializers.IntegerField(
        min_value=1, max_value=MAX_QUANTITY, help_text="New quantity (remove the line for 0)."
    )


class ZoneSerializer(serializers.Serializer):
    zone = serializers.RegexField(
        SLUG_REGEX,
        max_length=80,
        allow_null=True,
        help_text="Delivery-zone slug from GET /delivery-zones, or null to clear.",
    )


# --- Responses ------------------------------------------------------------------------

LINE_WARNING_CODES = ("unavailable", "limited_stock", "price_changed")
UNAVAILABLE_REASONS = ("not_sold", "out_of_stock")
BASKET_WARNING_CODES = ("basket_merged", "zone_unavailable")


class LineWarningSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=LINE_WARNING_CODES)
    reason = serializers.ChoiceField(
        choices=UNAVAILABLE_REASONS,
        allow_null=True,
        help_text="`unavailable` only: `not_sold` (hidden by the shop) or `out_of_stock`.",
    )
    available_quantity = serializers.IntegerField(
        allow_null=True,
        help_text=(
            "`limited_stock` only: how many can be bought now, given only when every "
            "product involved is at or below its low-stock number (D-079); otherwise null."
        ),
    )
    previous_price_kes = serializers.IntegerField(
        allow_null=True, min_value=1, help_text="`price_changed` only: the price last seen."
    )
    price_kes = serializers.IntegerField(
        allow_null=True, min_value=1, help_text="`price_changed` only: today's price."
    )


class BasketProductSerializer(serializers.Serializer):
    slug = serializers.CharField()
    name_en = serializers.CharField()
    name_sw = serializers.CharField(allow_null=True)
    unit_label = serializers.CharField()
    image = ImageSerializer(allow_null=True)
    tile_tone = serializers.ChoiceField(choices=TileTone.choices, allow_null=True)
    is_demo = serializers.BooleanField()


class BasketKitItemSerializer(serializers.Serializer):
    product = BasketProductSerializer()
    quantity = serializers.IntegerField(min_value=1, help_text="Units of this product per kit.")


class BasketKitSerializer(serializers.Serializer):
    slug = serializers.CharField()
    name_en = serializers.CharField()
    name_sw = serializers.CharField(allow_null=True)
    image = ImageSerializer(allow_null=True)
    tile_tone = serializers.ChoiceField(choices=TileTone.choices, allow_null=True)
    items = BasketKitItemSerializer(many=True)
    is_demo = serializers.BooleanField()


class BasketLineSerializer(serializers.Serializer):
    id = serializers.UUIDField(help_text="Line id for PATCH/DELETE /basket/lines/{id}.")
    kind = serializers.ChoiceField(choices=("product", "meal_kit"))
    product = BasketProductSerializer(allow_null=True, help_text="Set when kind = product.")
    meal_kit = BasketKitSerializer(allow_null=True, help_text="Set when kind = meal_kit.")
    quantity = serializers.IntegerField(min_value=1, max_value=MAX_QUANTITY)
    unit_price_kes = serializers.IntegerField(min_value=1, help_text="Today's price of one.")
    counted_quantity = serializers.IntegerField(
        min_value=0,
        help_text="How many count in the totals: 0 when unavailable, at most what stock allows.",
    )
    line_total_kes = serializers.IntegerField(min_value=0)
    kit_saving_kes = serializers.IntegerField(
        min_value=0, help_text="Meal kits: saving against buying the items separately."
    )
    is_available = serializers.BooleanField()
    warnings = LineWarningSerializer(many=True)


class BasketDeliverySerializer(serializers.Serializer):
    fee_kes = serializers.IntegerField(min_value=0, help_text="0 when free delivery applies.")
    standard_fee_kes = serializers.IntegerField(min_value=0)
    free_delivery_threshold_kes = serializers.IntegerField(
        allow_null=True, min_value=1, help_text="Null: no free delivery in this area."
    )
    amount_to_free_delivery_kes = serializers.IntegerField(
        allow_null=True, min_value=0, help_text='"Add KES X more for free delivery"; 0 = reached.'
    )
    is_free = serializers.BooleanField()


class BasketZoneSerializer(serializers.Serializer):
    slug = serializers.CharField()
    name = serializers.CharField()


class NotMergedItemSerializer(serializers.Serializer):
    """One guest item left out at sign-in (contract v0.3.3, Stage A BE-4)."""

    kind = serializers.ChoiceField(choices=("product", "meal_kit"))
    slug = serializers.CharField()
    name_en = serializers.CharField()
    name_sw = serializers.CharField(allow_null=True)
    quantity = serializers.IntegerField(
        min_value=1,
        help_text="How many the guest basket had that were not moved (O-14, v0.5.0), "
        'e.g. 3 for "3 × Tomatoes".',
    )


class BasketWarningSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=BASKET_WARNING_CODES)
    zone = serializers.CharField(
        allow_null=True, help_text="`zone_unavailable`: the slug that is no longer offered."
    )
    lines_added = serializers.IntegerField(allow_null=True)
    lines_combined = serializers.IntegerField(allow_null=True)
    quantity_capped = serializers.IntegerField(allow_null=True)
    lines_not_merged = serializers.IntegerField(allow_null=True)
    items_not_merged = NotMergedItemSerializer(
        many=True,
        allow_null=True,
        help_text=(
            "`basket_merged`: the guest items not moved (basket full, or no stock left "
            "after the customer's other lines), with names."
        ),
    )


class BasketSerializer(serializers.Serializer):
    lines = BasketLineSerializer(many=True)
    item_count = serializers.IntegerField(
        min_value=0, help_text="Sum of all line quantities (header badge)."
    )
    subtotal_kes = serializers.IntegerField(min_value=0)
    kit_savings_kes = serializers.IntegerField(min_value=0)
    zone = BasketZoneSerializer(allow_null=True)
    delivery = BasketDeliverySerializer(
        allow_null=True, help_text="Null until an available delivery area is chosen."
    )
    total_kes = serializers.IntegerField(
        allow_null=True,
        min_value=0,
        help_text="Subtotal + delivery fee; null without a delivery area. An estimate: "
        "checkout (Phase 6) confirms prices and stock again.",
    )
    warnings = BasketWarningSerializer(many=True)
    updated_at = serializers.DateTimeField(allow_null=True)


# --- Building the response --------------------------------------------------------------

_WARNING_FIELDS = ("reason", "available_quantity", "previous_price_kes", "price_kes")
_BASKET_WARNING_FIELDS = (
    "zone",
    "lines_added",
    "lines_combined",
    "quantity_capped",
    "lines_not_merged",
    "items_not_merged",
)


def _product_data(request, product) -> dict[str, Any]:
    images = list(product.images.all())  # prefetched in order (services._lines_queryset)
    first = images[0] if images else None
    return {
        "slug": product.slug,
        "name_en": product.name_en,
        "name_sw": product.name_sw or None,
        "unit_label": product.unit_label,
        "image": _image_data(request, first) if first is not None else None,
        "tile_tone": product.tile_tone or None,
        "is_demo": product.is_demo,
    }


def _kit_data(request, kit) -> dict[str, Any]:
    return {
        "slug": kit.slug,
        "name_en": kit.name_en,
        "name_sw": kit.name_sw or None,
        "image": (
            {
                "url": _image_url(request, kit.image),
                "alt_text": kit.image_alt_text,
                "width": None,
                "height": None,
            }
            if kit.image
            else None
        ),
        "tile_tone": kit.tile_tone or None,
        "items": [
            {"product": _product_data(request, item.product), "quantity": item.quantity}
            for item in catalogue.kit_items(kit)
        ],
        "is_demo": kit.is_demo,
    }


def _line_data(request, view: LineView) -> dict[str, Any]:
    return {
        "id": view.line.public_id,
        "kind": view.kind,
        "product": _product_data(request, view.item) if view.kind == "product" else None,
        "meal_kit": _kit_data(request, view.item) if view.kind == "meal_kit" else None,
        "quantity": view.line.quantity,
        "unit_price_kes": view.unit_price_kes,
        "counted_quantity": view.counted_quantity,
        "line_total_kes": view.line_total_kes,
        "kit_saving_kes": view.kit_saving_kes,
        "is_available": view.is_available,
        "warnings": [
            {"code": w["code"], **{f: w.get(f) for f in _WARNING_FIELDS}} for w in view.warnings
        ],
    }


def basket_data(request, view: BasketView) -> dict[str, Any]:
    """The response body for every basket endpoint."""
    return {
        "lines": [_line_data(request, line) for line in view.lines],
        "item_count": view.item_count,
        "subtotal_kes": view.subtotal_kes,
        "kit_savings_kes": view.kit_savings_kes,
        "zone": {"slug": view.zone.slug, "name": view.zone.name} if view.zone else None,
        "delivery": view.delivery,
        "total_kes": view.total_kes,
        "warnings": [
            {"code": w["code"], **{f: w.get(f) for f in _BASKET_WARNING_FIELDS}}
            for w in view.warnings
        ],
        "updated_at": view.basket.updated_at if view.basket is not None else None,
    }

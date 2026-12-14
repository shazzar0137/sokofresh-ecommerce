"""Catalogue business rules shared by the API, admin and (from Phase 5) the basket.

Keep these rules here, not in serializers or admin, so every caller gets the
same answer (review ARC-1). Inputs are model instances with their relations
already loaded (see selectors.py), so these functions run no queries.
"""

from dataclasses import dataclass

from apps.inventory.services import is_available

from .models import MealKit, MealKitItem, Product


def is_public(product: Product) -> bool:
    """On sale on the website: the product and its category are active."""
    return product.is_active and product.category.is_active


@dataclass(frozen=True)
class KitPricing:
    separate_total_kes: int
    saving_kes: int | None  # None when the kit is not cheaper


def kit_items(kit: MealKit) -> list[MealKitItem]:
    return list(kit.items.all())


def kit_pricing(kit: MealKit, items: list[MealKitItem] | None = None) -> KitPricing:
    """FR-10: the items' price bought separately, at today's prices, and the saving."""
    items = kit_items(kit) if items is None else items
    total = sum(item.product.price_kes * item.quantity for item in items)
    saving = total - kit.price_kes
    return KitPricing(separate_total_kes=total, saving_kes=saving if saving > 0 else None)


def kit_item_available(item: MealKitItem, kits: int = 1) -> bool:
    """FR-11: the product is on sale and has stock for ``kits`` kits."""
    product = item.product
    return is_public(product) and is_available(
        getattr(product, "stock_level", None), item.quantity * kits
    )


def kit_available(kit: MealKit, items: list[MealKitItem] | None = None, kits: int = 1) -> bool:
    items = kit_items(kit) if items is None else items
    return bool(items) and all(kit_item_available(item, kits) for item in items)


def kit_is_public(kit: MealKit, items: list[MealKitItem] | None = None) -> bool:
    """On sale on the website: the kit is active, has items, and every item's
    product is public. Same rule as the public kit list (``selectors.meal_kits``)."""
    items = kit_items(kit) if items is None else items
    return kit.is_active and bool(items) and all(is_public(item.product) for item in items)


def stock_of(product: Product) -> int:
    """Units available now (0 when no stock row). Uses the loaded ``stock_level``."""
    level = getattr(product, "stock_level", None)
    return level.quantity_available if level is not None else 0

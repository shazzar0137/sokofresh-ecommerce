"""Stock changes. The only code that writes StockLevel quantities.

Every change locks the product's StockLevel row (``SELECT ... FOR UPDATE``),
checks the result is not negative, saves it and appends a StockMovement, all in
one transaction. Two staff members adjusting at the same moment therefore
cannot lose an update or take stock below zero (backend analysis §3.4).
"""

from dataclasses import dataclass

from django.db import IntegrityError, transaction

from apps.catalogue.models import Product

from .models import StockLevel, StockMovement

MAX_STOCK = 1_000_000


class StockError(ValueError):
    """A stock change that cannot be made; ``code`` is stable for callers."""

    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class StockView:
    """What the storefront shows for a product's stock."""

    quantity_available: int
    in_stock: bool
    is_low: bool


def ensure_stock_level(product: Product) -> StockLevel:
    """The product's StockLevel, created at 0 if missing (safe under concurrency)."""
    try:
        return StockLevel.objects.get(product=product)
    except StockLevel.DoesNotExist:
        try:
            with transaction.atomic():
                return StockLevel.objects.create(product=product)
        except IntegrityError:
            return StockLevel.objects.get(product=product)


def _lock(product: Product) -> StockLevel:
    """The product's StockLevel row, locked until the transaction ends."""
    try:
        return StockLevel.objects.select_for_update().get(product=product)
    except StockLevel.DoesNotExist:
        ensure_stock_level(product)
        return StockLevel.objects.select_for_update().get(product=product)


def _apply(
    product: Product, level: StockLevel, new_quantity: int, reason: str, actor, note: str
) -> StockMovement | None:
    change = new_quantity - level.quantity_available
    if change == 0:
        return None
    level.quantity_available = new_quantity
    level.save(update_fields=["quantity_available", "updated_at"])
    return StockMovement.objects.create(
        product=product,
        change=change,
        quantity_after=new_quantity,
        reason=reason,
        actor=actor,
        note=note[:200],
    )


def set_stock(
    product: Product, quantity: int, *, actor=None, note: str = ""
) -> StockMovement | None:
    """Set the sellable quantity after a count (``daily_set``). No-op if unchanged."""
    if not isinstance(quantity, int) or isinstance(quantity, bool):
        raise StockError("Stock must be a whole number.", "invalid_quantity")
    if quantity < 0:
        raise StockError("Stock cannot be negative.", "negative_stock")
    if quantity > MAX_STOCK:
        raise StockError("That stock number is too large.", "quantity_too_large")
    with transaction.atomic():
        return _apply(
            product, _lock(product), quantity, StockMovement.Reason.DAILY_SET, actor, note
        )


def adjust_stock(product: Product, change: int, *, actor=None, note: str = "") -> StockMovement:
    """Add (positive) or remove (negative) stock (``adjustment``)."""
    if not isinstance(change, int) or isinstance(change, bool):
        raise StockError("The change must be a whole number.", "invalid_quantity")
    if change == 0:
        raise StockError("The change cannot be zero.", "zero_change")
    with transaction.atomic():
        level = _lock(product)
        new_quantity = level.quantity_available + change
        if new_quantity < 0:
            raise StockError(
                f"Only {level.quantity_available} in stock; cannot remove {-change}.",
                "negative_stock",
            )
        if new_quantity > MAX_STOCK:
            raise StockError("That stock number is too large.", "quantity_too_large")
        movement = _apply(
            product, level, new_quantity, StockMovement.Reason.ADJUSTMENT, actor, note
        )
    if movement is None:  # pragma: no cover - change != 0 always moves stock
        raise StockError("The change cannot be zero.", "zero_change")
    return movement


def is_available(level: StockLevel | None, quantity: int) -> bool:
    """Enough stock now for ``quantity`` units (information only; checkout re-checks)."""
    return level is not None and level.quantity_available >= quantity


def stock_view(level: StockLevel | None, store_threshold: int) -> StockView:
    """Storefront view of a (possibly missing) stock level.

    ``is_low``: in stock and at or below the product's threshold, or the store
    default when the product has none. A threshold of 0 turns the note off.
    """
    quantity = level.quantity_available if level is not None else 0
    threshold = (
        level.low_stock_threshold
        if level is not None and level.low_stock_threshold is not None
        else store_threshold
    )
    return StockView(
        quantity_available=quantity,
        in_stock=quantity > 0,
        is_low=0 < quantity <= threshold,
    )

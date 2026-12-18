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
    """Set the sellable quantity directly (``daily_set``). No-op if unchanged.

    Not for live stock counts: it ignores units held by open orders. Staff counts
    use ``set_stock_from_count``; this is for the demo seed and tests."""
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


# --- Order holds (Phase 6, A-2) ------------------------------------------------------
#
# Order stock movements are always built from the OrderReservation row: its
# product, its quantity and a link to it (DB review M3-M4). Callers hold the
# order row lock and lock stock rows in product-id order (the one lock order:
# backend/documentation/database/DATABASE.md, "Locks and lock order").


def lock_levels(product_ids) -> dict[int, StockLevel]:
    """Lock the StockLevel rows of these products in product-id order. A missing
    row is simply absent (counts as 0); this never creates one."""
    ids = sorted(set(product_ids))
    return {
        level.product_id: level
        for level in StockLevel.objects.select_for_update()
        .filter(product_id__in=ids)
        .order_by("product_id")
    }


def take_for_reservation(reservation, level: StockLevel) -> StockMovement:
    """Subtract a new reservation's units from its (locked) stock row."""
    if level.product_id != reservation.product_id:
        raise StockError("Stock row and reservation are for different products.", "mismatch")
    new_quantity = level.quantity_available - reservation.quantity
    if new_quantity < 0:
        raise StockError("Not enough stock for this reservation.", "negative_stock")
    level.quantity_available = new_quantity
    level.save(update_fields=["quantity_available", "updated_at"])
    return StockMovement.objects.create(
        product_id=reservation.product_id,
        change=-reservation.quantity,
        quantity_after=new_quantity,
        reason=StockMovement.Reason.ORDER_RESERVED,
        reservation=reservation,
    )


def return_for_reservation(reservation, reason: str, actor=None) -> StockMovement:
    """Add a released reservation's units back. Call only after the conditional
    update that set ``released_at`` changed the row; the database also refuses a
    second release movement for the same reservation."""
    if reason not in (StockMovement.Reason.ORDER_CANCELLED, StockMovement.Reason.ORDER_EXPIRED):
        raise StockError("Not a release reason.", "invalid_reason")
    level = _lock(reservation.product)
    new_quantity = level.quantity_available + reservation.quantity
    level.quantity_available = new_quantity
    level.save(update_fields=["quantity_available", "updated_at"])
    return StockMovement.objects.create(
        product_id=reservation.product_id,
        change=reservation.quantity,
        quantity_after=new_quantity,
        reason=reason,
        reservation=reservation,
        actor=actor,
    )


def held_quantity(product) -> int:
    """Units of this product held by open orders (neither released nor consumed)."""
    from django.db.models import Sum

    from apps.orders.models import OrderReservation

    total = OrderReservation.objects.filter(
        product=product, released_at__isnull=True, consumed_at__isnull=True
    ).aggregate(total=Sum("quantity"))["total"]
    return total or 0


# Order stages whose held items may already be off the shelf (picked, packed or
# on the van). The system does not track picking: held items count as on the
# shelf until delivery, so staff count before packing (D-097, KI-042).
PACKING_STATUSES = ("preparing", "out_for_delivery")


def held_breakdown(product) -> dict[str, int]:
    """Held units of this product by order status (open reservations only)."""
    from django.db.models import Sum

    from apps.orders.models import OrderReservation

    rows = (
        OrderReservation.objects.filter(
            product=product, released_at__isnull=True, consumed_at__isnull=True
        )
        .values("order__status")
        .annotate(total=Sum("quantity"))
    )
    return {row["order__status"]: row["total"] for row in rows}


def set_stock_from_count(
    product: Product, counted: int, *, actor=None, note: str = ""
) -> StockMovement | None:
    """Staff count what is on the shelf; units held by open orders are on the
    shelf too, so sellable = counted - held (plan §5.2 item 5). Without this a
    later release would count held units twice.

    Operational rule (D-097): **count before packing.** Every open order's items
    (waiting for payment, confirmed, being packed, on the way) are treated as
    still on the shelf until delivered, cancelled or expired; picking is not
    tracked. A count taken after items were packed understates sellable stock
    (never oversells); the admin page warns when such orders exist."""
    if not isinstance(counted, int) or isinstance(counted, bool):
        raise StockError("Stock must be a whole number.", "invalid_quantity")
    if counted < 0:
        raise StockError("Stock cannot be negative.", "negative_stock")
    if counted > MAX_STOCK:
        raise StockError("That stock number is too large.", "quantity_too_large")
    with transaction.atomic():
        level = _lock(product)  # holds and releases change under this same lock
        held = held_quantity(product)
        if counted < held:
            raise StockError(
                f"{held} are held by open orders, so the shelf count cannot be {counted}. "
                "Count again, or cancel the orders whose items are gone.",
                "count_below_held",
            )
        sellable = counted - held
        detail = f"counted {counted} = sellable {sellable} + held {held}"
        return _apply(
            product,
            level,
            sellable,
            StockMovement.Reason.DAILY_SET,
            actor,
            f"{detail}; {note}" if note else detail,  # detail first: notes are cut at 200
        )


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

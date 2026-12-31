"""Basket rules: finding the basket, changing it, reading it, and merging at sign-in.

All writes lock the basket row (``SELECT … FOR UPDATE``) first, so two tabs
adding the same item at the same moment cannot create two lines or lose an
update; the database constraints (models.py, migration 0002) are the backstop.

Stock: lines draw on shared stock. When checking an add or a quantity change,
the demand of **all** lines is counted (a product line and a kit containing the
same product use the same units). No stock is reserved (Phase 6).
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from django.contrib.sessions.backends.db import SessionStore as DbSessionStore
from django.contrib.sessions.models import Session
from django.db import IntegrityError, transaction
from django.db.models import Prefetch
from django.utils import timezone

from apps.catalogue import services as catalogue
from apps.catalogue.models import MealKit, MealKitItem, Product, ProductImage
from apps.delivery.models import DeliveryZone
from apps.inventory.services import stock_view
from apps.store.models import StoreSettings

from .models import MAX_LINES, MAX_QUANTITY, Basket, BasketLine

# Session keys (values live in the Django session, server-side).
GUEST_TOKEN_SESSION_KEY = "sokofresh_guest_basket"  # noqa: S105 - a key name, not a secret
MERGE_NOTICE_SESSION_KEY = "sokofresh_basket_merge_notice"


class BasketError(Exception):
    """A basket change that cannot be made. ``code`` is the problem-details code."""

    def __init__(self, code: str, message: str, *, status: int = 409, **extensions: Any) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.extensions = extensions


# --- Loading -----------------------------------------------------------------------

_PRODUCT_RELATED = ("category", "stock_level")


def _lines_queryset():
    images = ProductImage.objects.order_by("sort_order", "id")
    kit_items = (
        MealKitItem.objects.select_related("product", "product__category", "product__stock_level")
        .prefetch_related(Prefetch("product__images", queryset=images))
        .order_by("sort_order", "id")
    )
    return BasketLine.objects.select_related(
        "product", "product__category", "product__stock_level", "meal_kit"
    ).prefetch_related(
        Prefetch("product__images", queryset=images),
        Prefetch("meal_kit__items", queryset=kit_items),
    )


def _with_lines(queryset):
    return queryset.select_related("zone").prefetch_related(
        Prefetch("lines", queryset=_lines_queryset())
    )


def find_basket(request) -> Basket | None:
    """The visitor's basket, with lines loaded, or None (reads never create one)."""
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated:
        return _with_lines(Basket.objects.filter(user=user)).first()
    token = request.session.get(GUEST_TOKEN_SESSION_KEY)
    if not token:
        return None
    return _with_lines(Basket.objects.filter(guest_token=token)).first()


def _lock_or_create_for_user(user) -> tuple[Basket, bool]:
    """The user's basket, locked; created (True) if they had none."""
    basket = Basket.objects.select_for_update().filter(user=user).first()
    if basket is not None:
        return basket, False
    created = False
    try:
        with transaction.atomic():
            Basket.objects.create(user=user)
            created = True
    except IntegrityError:
        pass  # created by a parallel request
    return Basket.objects.select_for_update().get(user=user), created


def _lock_or_create(request) -> Basket:
    """The visitor's basket, created if needed, locked for this transaction."""
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated:
        return _lock_or_create_for_user(user)[0]
    # Lock the stored session row first (when there is one) and trust its token:
    # a parallel tab waits here, and a token left by a rolled-back first add
    # still goes through the lock (RR-2).
    stored = _token_from_locked_session(request)
    token = request.session.get(GUEST_TOKEN_SESSION_KEY) if stored is _NO_ROW else stored
    if token:
        basket = Basket.objects.select_for_update().filter(guest_token=token).first()
        if basket is not None:
            if request.session.get(GUEST_TOKEN_SESSION_KEY) != str(basket.guest_token):
                # Only when it differs: an unchanged session is not saved again
                # (re-review SA-1).
                request.session[GUEST_TOKEN_SESSION_KEY] = str(basket.guest_token)
            return basket
    basket = Basket.objects.create(guest_token=uuid.uuid4())
    request.session[GUEST_TOKEN_SESSION_KEY] = str(basket.guest_token)
    if isinstance(request.session, DbSessionStore) and request.session.session_key:
        # Saved inside the transaction (the session row is locked), so a
        # parallel first write from another tab waits and then finds this
        # basket instead of creating a second one (Phase 5 review M2).
        request.session.save()
    return basket


_NO_ROW = object()  # sentinel: no stored session row to lock


def _token_from_locked_session(request):
    """Lock this visitor's stored session row and read the basket token from it.

    Two tabs of one browser share the session: the second write waits here for
    the first to commit. Visitors without a stored session yet (a brand-new
    browser) have nothing to lock (KI-028): ``_NO_ROW`` is returned.
    """
    if not isinstance(request.session, DbSessionStore) or not request.session.session_key:
        return _NO_ROW
    row = (
        Session.objects.select_for_update().filter(session_key=request.session.session_key).first()
    )
    if row is None:
        return _NO_ROW
    return request.session.decode(row.session_data).get(GUEST_TOKEN_SESSION_KEY)


def _reload(basket: Basket) -> Basket:
    return _with_lines(Basket.objects.filter(pk=basket.pk)).get()


# --- Stock arithmetic ----------------------------------------------------------------


def _kit_items(kit: MealKit) -> list[MealKitItem]:
    return list(kit.items.all())


def _demand(lines, exclude: BasketLine | None = None) -> dict[int, int]:
    """Units of each product the lines ask for (kits count their items)."""
    demand: dict[int, int] = defaultdict(int)
    for line in lines:
        if exclude is not None and line.pk == exclude.pk:
            continue
        if line.product_id:
            demand[line.product_id] += line.quantity
        else:
            for item in _kit_items(line.meal_kit):
                demand[item.product_id] += item.quantity * line.quantity
    return demand


def _parts(item: Product | MealKit) -> list[tuple[Product, int]]:
    """(product, units per 1 of the item) for a product or a kit."""
    if isinstance(item, Product):
        return [(item, 1)]
    return [(ki.product, ki.quantity) for ki in _kit_items(item)]


def _max_quantity(item: Product | MealKit, other_demand: dict[int, int]) -> int:
    """Most of ``item`` this basket could hold, given the other lines' demand."""
    best = MAX_QUANTITY
    for product, per_item in _parts(item):
        free = catalogue.stock_of(product) - other_demand.get(product.pk, 0)
        best = min(best, max(free, 0) // per_item)
    return best


def _store_low_stock_threshold() -> int:
    return StoreSettings.current().low_stock_threshold


def _may_show_exact(item: Product | MealKit, store_threshold: int) -> bool:
    """D-079 (Stage A BE-3): the basket names an exact quantity only where the
    catalogue would (D-056): every product involved is sold out or at/below its
    low-stock number. Otherwise warnings and errors carry no number. Residual
    (accepted, KI-031): ``counted_quantity``/line totals count only what can be
    bought, a merge caps at stock, and yes/no answers can be probed, so stock
    below 99 can still be inferred with effort."""
    for product, _per_item in _parts(item):
        view = stock_view(getattr(product, "stock_level", None), store_threshold)
        if view.in_stock and not view.is_low:
            return False
    return True


def _is_on_sale(item: Product | MealKit) -> bool:
    if isinstance(item, Product):
        return catalogue.is_public(item)
    return catalogue.kit_is_public(item)


def _price(item: Product | MealKit) -> int:
    return item.price_kes


# --- Writes --------------------------------------------------------------------------


def _check_quantity(quantity: int) -> None:
    if not isinstance(quantity, int) or isinstance(quantity, bool) or not 1 <= quantity:
        raise BasketError("validation_error", "Quantity must be a whole number from 1.", status=422)
    if quantity > MAX_QUANTITY:
        raise BasketError(
            "quantity_limit",
            f"At most {MAX_QUANTITY} of one item per basket.",
            max_quantity=MAX_QUANTITY,
        )


def _check_stock(item, quantity: int, lines, exclude: BasketLine | None) -> None:
    limit = _max_quantity(item, _demand(lines, exclude=exclude))
    if quantity > limit:
        if not _may_show_exact(item, _store_low_stock_threshold()):
            # No number (D-079): ``max_quantity`` is left out.
            raise BasketError("insufficient_stock", "We don't have that many in stock right now.")
        if limit == 0:
            raise BasketError("insufficient_stock", "This item is sold out.", max_quantity=0)
        raise BasketError(
            "insufficient_stock",
            f"Only {limit} can be added now.",
            max_quantity=limit,
        )


def _locked_lines(basket: Basket) -> list[BasketLine]:
    return list(_lines_queryset().filter(basket=basket))


def add_item(request, item: Product | MealKit, quantity: int = 1) -> Basket:
    """Add ``quantity`` of a product or kit (added to an existing line)."""
    _check_quantity(quantity)
    if not _is_on_sale(item):
        raise BasketError("item_unavailable", "This item is not on sale.")
    with transaction.atomic():
        basket = _lock_or_create(request)
        lines = _locked_lines(basket)
        key = "product_id" if isinstance(item, Product) else "meal_kit_id"
        existing = next((ln for ln in lines if getattr(ln, key) == item.pk), None)
        new_quantity = quantity + (existing.quantity if existing else 0)
        if new_quantity > MAX_QUANTITY:
            raise BasketError(
                "quantity_limit",
                f"At most {MAX_QUANTITY} of one item per basket.",
                max_quantity=MAX_QUANTITY,
            )
        _check_stock(item, new_quantity, lines, exclude=existing)
        if existing is not None:
            # price_seen_kes is left alone: only the review step accepts a new
            # price, so adding more never hides a price_changed warning.
            existing.quantity = new_quantity
            existing.save(update_fields=["quantity", "updated_at"])
        else:
            if len(lines) >= MAX_LINES:
                raise BasketError(
                    "basket_full", f"A basket can hold at most {MAX_LINES} different items."
                )
            BasketLine.objects.create(
                basket=basket,
                product=item if isinstance(item, Product) else None,
                meal_kit=item if isinstance(item, MealKit) else None,
                quantity=new_quantity,
                price_seen_kes=_price(item),
            )
        basket.save(update_fields=["updated_at"])
    return _reload(basket)


def _locked_line(request, line_id) -> tuple[Basket, BasketLine, list[BasketLine]]:
    basket = _locked_existing(request)
    lines = _locked_lines(basket)
    line = next((ln for ln in lines if str(ln.public_id) == str(line_id)), None)
    if line is None:
        raise BasketError("not_found", "This item is not in the basket.", status=404)
    return basket, line, lines


def _locked_existing(request) -> Basket:
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated:
        basket = Basket.objects.select_for_update().filter(user=user).first()
    else:
        token = request.session.get(GUEST_TOKEN_SESSION_KEY)
        basket = (
            Basket.objects.select_for_update().filter(guest_token=token).first() if token else None
        )
    if basket is None:
        raise BasketError("not_found", "This item is not in the basket.", status=404)
    return basket


def set_quantity(request, line_id, quantity: int) -> Basket:
    """Set a line's quantity. Lowering is always allowed (even if the item is no
    longer on sale or short of stock); raising is checked against stock."""
    _check_quantity(quantity)
    with transaction.atomic():
        basket, line, lines = _locked_line(request, line_id)
        item = line.product or line.meal_kit
        if quantity > line.quantity:
            if not _is_on_sale(item):
                raise BasketError("item_unavailable", "This item is not on sale.")
            _check_stock(item, quantity, lines, exclude=line)
        line.quantity = quantity  # price_seen_kes unchanged (see add_item)
        line.save(update_fields=["quantity", "updated_at"])
        basket.save(update_fields=["updated_at"])
    return _reload(basket)


def remove_line(request, line_id) -> Basket:
    with transaction.atomic():
        basket, line, _ = _locked_line(request, line_id)
        line.delete()
        basket.save(update_fields=["updated_at"])
    return _reload(basket)


def set_zone(request, zone_slug: str | None) -> Basket:
    """Choose the delivery area (an active zone) or clear it (None)."""
    zone = None
    if zone_slug:
        zone = DeliveryZone.objects.filter(slug=zone_slug, is_active=True).first()
        if zone is None:
            raise BasketError("validation_error", "Choose an available delivery area.", status=422)
    with transaction.atomic():
        basket = _lock_or_create(request)
        basket.zone = zone
        basket.save(update_fields=["zone", "updated_at"])
    return _reload(basket)


def acknowledge_prices(request) -> Basket | None:
    """The customer has seen today's prices: clear the ``price_changed`` warnings."""
    with transaction.atomic():
        basket = find_basket(request)
        if basket is None:
            return None
        basket = Basket.objects.select_for_update().get(pk=basket.pk)
        for line in _locked_lines(basket):
            price = _price(line.product or line.meal_kit)
            if line.price_seen_kes != price:
                line.price_seen_kes = price
                line.save(update_fields=["price_seen_kes", "updated_at"])
        basket.save(update_fields=["updated_at"])  # a change (D-078 lifetime)
    return _reload(basket)


# --- Merge at sign-in (D-064) ----------------------------------------------------------


def merge_guest_basket(request, user) -> dict[str, int] | None:
    """Combine the session's guest basket into ``user``'s basket, then delete it.

    - Every combined or moved line is capped at what stock allows **after the
      account basket's other lines** (kits count their items), and at 99.
    - Same item in both: quantities added, then capped.
    - Only when the shop really has none (sold out: no stock at all, whatever
      the basket holds) is the larger of the two quantities kept, so the line
      stays visible, flagged and not counted; nothing is dropped (Stage B R-1).
    - In stock, but the customer's other lines already use all of it (limit 0
      after them, re-review SB-1): a combined line keeps the customer's own
      quantity (never raised); a guest-only line is not moved and is listed
      in ``items_not_merged``, so the basket never asks for more than stock.
    - ``quantity_capped`` counts exactly the lines whose quantity was lowered.
    - New items move across while the account basket has room (50 lines);
      items that do not fit are reported (``lines_not_merged``, with names).
    - Moved lines join after the customer's own lines (created_at = merge
      time, RB-1), so they never take stock the customer's lines are counted
      on; a combined line keeps the customer's place.
    - Zone: the zone of the basket changed most recently (``updated_at``; the
      guest basket wins a tie) if it has one, else the other basket's zone.
    - Idempotent: the guest basket is deleted and the session key removed, so a
      repeated sign-in merges nothing.
    Returns a notice dict (also kept in the session for the next basket read),
    or None when there was nothing to merge.
    """
    token = request.session.get(GUEST_TOKEN_SESSION_KEY)
    if not token:
        return None
    with transaction.atomic():
        guest = Basket.objects.select_for_update().filter(guest_token=token).first()
        if guest is None:
            request.session.pop(GUEST_TOKEN_SESSION_KEY, None)
            return None
        account, account_is_new = _lock_or_create_for_user(user)
        account_lines = _locked_lines(account)
        guest_lines = _locked_lines(guest)
        notice = {
            "lines_added": 0,
            "lines_combined": 0,
            "quantity_capped": 0,
            "lines_not_merged": 0,
            "items_not_merged": [],
        }

        by_item = {(ln.product_id, ln.meal_kit_id): ln for ln in account_lines}
        # One time for all moved lines (they keep their guest order by id), and
        # always after the customer's newest line, even if another app server's
        # clock runs ahead (RB-1 review note).
        merged_at = max(
            [timezone.now()] + [ln.created_at + timedelta(microseconds=1) for ln in account_lines]
        )
        for gl in guest_lines:
            target = by_item.get((gl.product_id, gl.meal_kit_id))
            item = gl.product or gl.meal_kit
            if target is not None:
                total = target.quantity + gl.quantity
                limit = _max_quantity(item, _demand(account_lines, exclude=target))
                if _max_quantity(item, {}) == 0:
                    # Sold out: keep the larger quantity (visible, not counted).
                    quantity = max(target.quantity, gl.quantity)
                elif limit == 0:
                    # In stock, but the other lines use all of it: keep the
                    # customer's own quantity, never raise it (SB-1).
                    quantity = target.quantity
                else:
                    quantity = min(total, MAX_QUANTITY, limit)
                if quantity < total:  # lowered by stock or by the 99 limit
                    notice["quantity_capped"] += 1
                target.quantity = quantity
                target.save(update_fields=["quantity", "updated_at"])
                notice["lines_combined"] += 1
            elif len(account_lines) < MAX_LINES and not (
                _max_quantity(item, _demand(account_lines)) == 0 and _max_quantity(item, {}) > 0
            ):
                # (A sold-out item moves at its own quantity, shown unavailable;
                # an in-stock item whose stock the other lines use does not move,
                # see the else branch.)
                limit = _max_quantity(item, _demand(account_lines))
                if 1 <= limit < gl.quantity:
                    gl.quantity = limit
                    notice["quantity_capped"] += 1
                gl.basket = account
                # RB-1: a moved line joins after the customer's own lines. The
                # basket counts stock oldest line first, so keeping the guest's
                # older created_at would let it take the customer's units later
                # (restock of a sold-out kit part, or a lower stock count).
                gl.created_at = merged_at
                gl.save(update_fields=["basket", "quantity", "created_at", "updated_at"])
                account_lines.append(gl)
                notice["lines_added"] += 1
            else:
                # Basket full (50 lines), or no stock left for it after the
                # customer's other lines (SB-1).
                notice["lines_not_merged"] += 1
                # Named, so nothing is dropped silently (adversarial ADV-10).
                # With the shop's own names (Stage A BE-4, FB-8).
                notice["items_not_merged"].append(
                    {
                        "kind": "product" if isinstance(item, Product) else "meal_kit",
                        "slug": item.slug,
                        "name_en": item.name_en,
                        "name_sw": item.name_sw or None,
                        # O-14 (v0.5.0): "3 × Tomatoes".
                        "quantity": gl.quantity,
                    }
                )

        guest_is_newer = account_is_new or guest.updated_at >= account.updated_at
        newest, other = (guest, account) if guest_is_newer else (account, guest)
        account.zone_id = newest.zone_id or other.zone_id
        guest.delete()
        account.save(update_fields=["zone", "updated_at"])
    request.session.pop(GUEST_TOKEN_SESSION_KEY, None)
    if any(notice.values()):
        request.session[MERGE_NOTICE_SESSION_KEY] = notice
    return notice


# --- Reading ---------------------------------------------------------------------------


@dataclass
class LineView:
    line: BasketLine
    kind: str
    item: Product | MealKit
    unit_price_kes: int
    counted_quantity: int
    line_total_kes: int
    kit_saving_kes: int
    is_available: bool
    warnings: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class BasketView:
    basket: Basket | None
    lines: list[LineView]
    item_count: int
    subtotal_kes: int
    kit_savings_kes: int
    zone: DeliveryZone | None
    delivery: dict[str, Any] | None
    total_kes: int | None
    warnings: list[dict[str, Any]]


def _line_view(line: BasketLine, allocated: dict[int, int], store_threshold: int) -> LineView:
    """One line's figures. ``allocated``: units of each product already counted
    by earlier lines (basket order); updated with this line's counted units, so
    two lines never count the same stock twice (Phase 5 review M4)."""
    item = line.product or line.meal_kit
    kind = "product" if line.product_id else "meal_kit"
    price = _price(item)
    warnings: list[dict[str, Any]] = []
    if not _is_on_sale(item):
        warnings.append({"code": "unavailable", "reason": "not_sold"})
        return LineView(line, kind, item, price, 0, 0, 0, False, warnings)
    alone = _max_quantity(item, {})
    if alone == 0:
        warnings.append({"code": "unavailable", "reason": "out_of_stock"})
        return LineView(line, kind, item, price, 0, 0, 0, False, warnings)
    # What this line can have after the lines before it (basket order): the
    # same figure for the totals and the warning (RR-4).
    # 0 here means the stock exists but earlier lines use it: the line stays
    # available with limited_stock 0 (not "out of stock"), and a price change
    # is still shown (re-review L-2).
    available = _max_quantity(item, allocated)
    counted = min(line.quantity, available)
    for product, per_item in _parts(item):
        allocated[product.pk] = allocated.get(product.pk, 0) + counted * per_item
    if line.quantity > available:
        warnings.append(
            {
                "code": "limited_stock",
                # Exact only where the catalogue shows it (D-079), else null.
                "available_quantity": available if _may_show_exact(item, store_threshold) else None,
            }
        )
    if line.price_seen_kes != price:
        warnings.append(
            {"code": "price_changed", "previous_price_kes": line.price_seen_kes, "price_kes": price}
        )
    saving = 0
    if kind == "meal_kit":
        saving = (catalogue.kit_pricing(item, _kit_items(item)).saving_kes or 0) * counted
    return LineView(line, kind, item, price, counted, price * counted, saving, True, warnings)


def build_view(basket: Basket | None, request=None) -> BasketView:
    """Everything the basket screen shows, computed from today's data."""
    lines = list(basket.lines.all()) if basket is not None else []
    allocated: dict[int, int] = {}
    store = StoreSettings.current()
    views = [_line_view(line, allocated, store.low_stock_threshold) for line in lines]
    subtotal = sum(v.line_total_kes for v in views)
    savings = sum(v.kit_saving_kes for v in views)
    warnings: list[dict[str, Any]] = []
    if request is not None:
        notice = request.session.pop(MERGE_NOTICE_SESSION_KEY, None)
        if notice:
            # A notice stored before contract v0.3.3 held bare slugs, and one
            # stored before v0.5.0 has no quantity (O-14): count it as one.
            notice["items_not_merged"] = [
                {"quantity": 1, **entry}
                if isinstance(entry, dict)
                else {
                    "kind": "product",
                    "slug": entry,
                    "name_en": entry,
                    "name_sw": None,
                    "quantity": 1,
                }
                for entry in notice.get("items_not_merged") or []
            ]
            warnings.append({"code": "basket_merged", **notice})
    zone = basket.zone if basket is not None else None
    if zone is not None and not zone.is_active:
        warnings.append({"code": "zone_unavailable", "zone": zone.slug})
        zone = None
    delivery = None
    total = None
    if zone is not None:
        threshold = zone.effective_free_delivery_threshold(store.free_delivery_threshold_kes)
        free = threshold is not None and subtotal >= threshold
        fee = 0 if free else zone.fee_kes
        delivery = {
            "fee_kes": fee,
            "standard_fee_kes": zone.fee_kes,
            "free_delivery_threshold_kes": threshold,
            "amount_to_free_delivery_kes": (
                None if threshold is None else max(threshold - subtotal, 0)
            ),
            "is_free": free,
        }
        total = subtotal + fee
    return BasketView(
        basket=basket,
        lines=views,
        item_count=sum(line.quantity for line in lines),
        subtotal_kes=subtotal,
        kit_savings_kes=savings,
        zone=zone,
        delivery=delivery,
        total_kes=total,
        warnings=warnings,
    )


# --- Checkout figures (Phase 6, contract v0.4.0) -------------------------------------


@dataclass
class RequestedTotals:
    """Totals over the quantities the customer asked for (not the counted ones):
    the same rule an order is charged by (CONTRACTS.md, CD-8)."""

    subtotal_kes: int
    kit_savings_kes: int
    has_stock_problems: bool
    line_count: int


def requested_totals(view: BasketView) -> RequestedTotals:
    subtotal = savings = 0
    problems = False
    for lv in view.lines:
        subtotal += lv.unit_price_kes * lv.line.quantity
        if lv.kind == "meal_kit":
            per_kit = catalogue.kit_pricing(lv.item, _kit_items(lv.item)).saving_kes or 0
            savings += per_kit * lv.line.quantity
        if not lv.is_available or lv.counted_quantity < lv.line.quantity:
            problems = True
    return RequestedTotals(subtotal, savings, problems, len(view.lines))


def delivery_fee(zone: DeliveryZone, subtotal_kes: int) -> tuple[int, int | None]:
    """(fee, effective free-delivery threshold) for a zone and a subtotal."""
    threshold = zone.effective_free_delivery_threshold(
        StoreSettings.current().free_delivery_threshold_kes
    )
    free = threshold is not None and subtotal_kes >= threshold
    return (0 if free else zone.fee_kes), threshold

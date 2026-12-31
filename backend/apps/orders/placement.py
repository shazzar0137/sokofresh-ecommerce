"""Placing an order (contract v0.4.0 C-7; plan §5.1–5.4; A-1, A-2, A-4, A-6, A-7).

One transaction, locks taken in the one order used everywhere (the
authoritative table: backend/documentation/database/DATABASE.md, "Locks and
lock order"):

    basket row -> address row -> stock rows by product id -> slot row

The new order row is inserted only **after** the slot lock, on purpose: the
insert takes a KEY SHARE lock on the slot row (foreign key). Inserting before
locking the slot would let two placements for one slot both hold KEY SHARE and
then both wait for FOR UPDATE: a deadlock (M5 review L4).

1. Lazy expiry first, **outside** the transaction: overdue unpaid orders that
   hold this basket's products are expired, each in its own short transaction
   (``orders.services.expire_overdue``), so nothing here ever waits for an order
   lock while holding stock.
2. The customer's basket row is locked. Two identical requests therefore run
   one after the other: the second finds the key and replays (200).
3. Checks in the contract's order; the first that fails answers and nothing is
   written (a refused request records nothing, so its key can be sent again).
4. Stock is read **only from locked stock rows**, line by line in basket order
   (kits count their parts). A line is never shrunk: one short line refuses the
   whole order (409 ``out_of_stock``).
5. The slot row is locked last and its active orders counted with the same
   predicate the quote uses (``active_orders_q``).
6. Order, lines (snapshots), reservations (one per product, stock taken with a
   movement built from the reservation row), the placement status event, and
   the emptied basket all commit together.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from apps.basket import services as basket_services
from apps.basket.models import Basket, BasketLine
from apps.catalogue import services as catalogue
from apps.catalogue.models import MealKit, Product
from apps.delivery.models import Address, DeliverySlot, DeliveryZone
from apps.delivery.quote import active_orders_q
from apps.delivery.services import CheckoutError, ensure_pin_still_fits, field_error
from apps.inventory import services as stock
from apps.inventory.services import stock_view
from apps.store.models import StoreSettings

from . import services
from .models import Order, OrderLine, OrderReservation, OrderStatusEvent, new_reference

REFERENCE_ATTEMPTS = 5
REFERENCE_CONSTRAINT = "orders_order_reference_key"  # unique=True on Order.reference
KEY_CONSTRAINT = "order_unique_customer_key"  # (customer, idempotency_key)
S = Order.Status


# --- Idempotency -----------------------------------------------------------------------


def canonical_hash(data: dict[str, Any]) -> str:
    """SHA-256 of the canonical request (CONTRACTS.md, C-7): sorted keys, no
    spaces, lower-case hyphenated UUIDs, an integer total, ``slot`` null when absent.
    Fields outside the contract are not hashed."""
    slot = data.get("slot")
    body = {
        "address": str(uuid.UUID(str(data["address"]))),
        "expected_total_kes": int(data["expected_total_kes"]),
        "payment_timing": data["payment_timing"],
        "slot": str(uuid.UUID(str(slot))) if slot is not None else None,
    }
    text = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# --- Figures ---------------------------------------------------------------------------


@dataclass
class _Line:
    basket_line: BasketLine
    kind: str
    item: Product | MealKit
    parts: list[tuple[Product, int]]  # (product, units per one item)
    unit_price_kes: int
    kit_saving_kes: int  # per one kit

    @property
    def quantity(self) -> int:
        return self.basket_line.quantity


@dataclass
class _Totals:
    subtotal_kes: int
    kit_savings_kes: int
    delivery_fee_kes: int | None
    total_kes: int | None

    def as_dict(self) -> dict[str, int | None]:
        return {
            "subtotal_kes": self.subtotal_kes,
            "kit_savings_kes": self.kit_savings_kes,
            "delivery_fee_kes": self.delivery_fee_kes,
            "total_kes": self.total_kes,
        }


@dataclass
class _Problem:
    status: int
    code: str
    message: str
    extensions: dict[str, Any] = field(default_factory=dict)


def _lines(basket: Basket) -> list[_Line]:
    """The basket's lines in basket order (oldest first), with today's prices."""
    result = []
    for line in basket_services._locked_lines(basket):  # ordered created_at, id
        if line.product_id:
            item = line.product
            parts = [(item, 1)]
            saving = 0
        else:
            item = line.meal_kit
            items = catalogue.kit_items(item)
            parts = [(ki.product, ki.quantity) for ki in items]
            saving = catalogue.kit_pricing(item, items).saving_kes or 0
        result.append(
            _Line(
                basket_line=line,
                kind="product" if line.product_id else "meal_kit",
                item=item,
                parts=parts,
                unit_price_kes=item.price_kes,
                kit_saving_kes=saving,
            )
        )
    return result


def _totals(lines: list[_Line], zone: DeliveryZone | None) -> _Totals:
    """Requested quantities × today's prices (CD-8); no fee without an active zone."""
    subtotal = sum(line.unit_price_kes * line.quantity for line in lines)
    savings = sum(line.kit_saving_kes * line.quantity for line in lines)
    if zone is None:
        return _Totals(subtotal, savings, None, None)
    fee, _threshold = basket_services.delivery_fee(zone, subtotal)
    return _Totals(subtotal, savings, fee, subtotal + fee)


def _on_sale(line: _Line) -> bool:
    if line.kind == "product":
        return catalogue.is_public(line.item)
    return catalogue.kit_is_public(line.item)


def _shortages(
    lines: list[_Line], levels: dict[int, Any], store_threshold: int
) -> list[dict[str, Any]]:
    """Lines that cannot be supplied in full from the **locked** stock rows,
    counting earlier lines first (basket order; kits count their parts)."""
    allocated: dict[int, int] = defaultdict(int)
    short = []
    for line in lines:
        if _on_sale(line):
            free = min(
                max(_level_quantity(levels, product.pk) - allocated[product.pk], 0) // per_item
                for product, per_item in line.parts
            )
        else:
            free = 0
        supplied = min(line.quantity, free)
        for product, per_item in line.parts:
            allocated[product.pk] += supplied * per_item
        if supplied < line.quantity:
            # Not on sale: an exact 0. Otherwise exact only where every part is
            # (D-079), judged on the locked rows.
            exact = (free == 0 and not _on_sale(line)) or all(
                _shows_exact(levels.get(product.pk), store_threshold) for product, _ in line.parts
            )
            short.append(
                {
                    "line_id": str(line.basket_line.public_id),
                    "kind": line.kind,
                    "slug": line.item.slug,
                    "name_en": line.item.name_en,
                    "name_sw": line.item.name_sw or None,
                    "requested_quantity": line.quantity,
                    "available_quantity": free if exact else None,
                }
            )
    return short


def _level_quantity(levels: dict[int, Any], product_id: int) -> int:
    level = levels.get(product_id)
    return level.quantity_available if level is not None else 0


def _shows_exact(level, store_threshold: int) -> bool:
    """D-079: an exact number only where the catalogue shows one (sold out, or
    at/below the low-stock number), judged on the locked row."""
    view = stock_view(level, store_threshold)
    return not view.in_stock or view.is_low


# --- Placing -----------------------------------------------------------------------------


@dataclass
class Placed:
    order: Order
    created: bool  # False: identical retry (200 replay)


def place_order(customer, idempotency_key: uuid.UUID, data: dict[str, Any]) -> Placed:
    """Place an order from the customer's basket, or raise CheckoutError.

    Backstop (plan §5.3): if the (customer, key) unique constraint ever fires
    (the basket row lock makes it unreachable today), the answer is the replay
    or 422, never a 500."""
    try:
        return _place_order(customer, idempotency_key, data)
    except IntegrityError as exc:
        if _constraint(exc) != KEY_CONSTRAINT:
            raise
        existing = Order.objects.get(customer=customer, idempotency_key=idempotency_key)
        if existing.request_hash == canonical_hash(data):
            return Placed(existing, created=False)
        raise CheckoutError(
            422,
            "idempotency_key_reused",
            "This request key was already used for a different order. "
            "Press Place order again to send a new one.",
        ) from None


def _constraint(exc: IntegrityError) -> str | None:
    return getattr(getattr(exc.__cause__, "diag", None), "constraint_name", None)


def _place_order(customer, idempotency_key: uuid.UUID, data: dict[str, Any]) -> Placed:
    request_hash = canonical_hash(data)

    # 1. Lazy expiry before any lock (own short transactions, skip_locked).
    product_ids = _basket_product_ids(customer)
    if product_ids:
        services.expire_overdue(product_ids=product_ids, actor=services.SYSTEM_API)

    with transaction.atomic():
        # 2. The customer's basket row: identical requests queue here.
        basket = Basket.objects.select_for_update().filter(user=customer).first()

        # 3a. The key: replay or refuse a different request.
        existing = Order.objects.filter(customer=customer, idempotency_key=idempotency_key).first()
        if existing is not None:
            if existing.request_hash == request_hash:
                return Placed(existing, created=False)
            raise CheckoutError(
                422,
                "idempotency_key_reused",
                "This request key was already used for a different order. "
                "Press Place order again to send a new one.",
            )

        # 3b. Something to order.
        lines = _lines(basket) if basket is not None else []
        if not lines:
            raise CheckoutError(400, "basket_empty", "Your basket is empty.")

        # 3c. Address and slot fields.
        # Locked (no-key) so a parallel delete waits and the order's address
        # link stays valid until commit (M5 review L2).
        address = (
            Address.objects.select_for_update(no_key=True, of=("self",))
            .select_related("zone")
            .filter(customer=customer, public_id=data["address"])
            .first()
        )
        if address is None:
            raise field_error("address", "Choose one of your saved addresses.")
        zone = address.zone
        slot = _slot_field(zone, data.get("slot"))

        # 3d. The saved pin still fits its zone (no Google call while placing); the
        # quote runs the same check (CD-10).
        ensure_pin_still_fits(address, zone)

        # 3e. The 409s, in the contract's order, each with the totals.
        store = StoreSettings.current()
        # D-098/D-099 (KI-044): counted under the basket row lock, so two parallel
        # placements by one customer cannot both slip under the cap.
        open_now = open_order_count(customer)
        if open_now >= store.max_open_orders:
            _refuse(
                _Problem(
                    409,
                    "too_many_open_orders",
                    f"You already have {open_now} open orders. Wait for one to be delivered "
                    "or cancelled, then try again.",
                    {"limit": store.max_open_orders, "open_orders": open_now},
                ),
                _totals(lines, zone if zone.is_active else None),
            )
        if not zone.is_active:
            _refuse(
                _Problem(409, "zone_unavailable", "We don't deliver to this area at the moment."),
                _totals(lines, None),
            )
        totals = _totals(lines, zone)
        if not _payment_allowed(store, data["payment_timing"]):
            _refuse(
                _Problem(
                    409,
                    "payment_timing_unavailable",
                    "This way to pay is not available right now. Choose another.",
                ),
                totals,
            )
        levels = stock.lock_levels(
            {product.pk for line in lines for product, _per_item in line.parts}
        )
        short = _shortages(lines, levels, store.low_stock_threshold)
        if short:
            _refuse(
                _Problem(
                    409,
                    "out_of_stock",
                    "Some items in your basket can't be supplied in full. "
                    "Change them in your basket, then try again.",
                    {"lines": short},
                ),
                totals,
            )
        if slot is not None:
            slot, problem = _slot_problem(slot)
            if problem is not None:
                _refuse(problem, totals)
        if data["expected_total_kes"] != totals.total_kes:
            _refuse(
                _Problem(
                    409,
                    "price_changed",
                    "Prices or the delivery fee changed. Check the new total and place the "
                    "order again.",
                ),
                totals,
            )

        # 4. Write everything.
        now = timezone.now()  # after every lock: the hold never starts before a wait
        order = _create_order(
            customer=customer,
            idempotency_key=idempotency_key,
            request_hash=request_hash,
            data=data,
            address=address,
            zone=zone,
            slot=slot,
            totals=totals,
            store=store,
            now=now,
        )
        _write_lines(order, lines)
        _reserve(order, lines, levels)
        OrderStatusEvent.objects.create(
            order=order,
            changed_at=order.placed_at,  # not the transaction start (M5 review L5)
            from_status="",
            to_status=order.status,
            actor_kind="customer",
            actor=customer,
            source="api",
        )
        BasketLine.objects.filter(basket=basket).delete()
        basket.save(update_fields=["updated_at"])
    return Placed(order, created=True)


def open_order_count(customer) -> int:
    """D-099: open = waiting for payment and not yet overdue, being checked (a
    code sent: no automatic end, P7-4; contract v0.5.0), confirmed, being
    prepared or out for delivery."""
    now = timezone.now()
    return (
        Order.objects.filter(customer=customer)
        .filter(
            Q(
                status__in=(
                    S.AWAITING_VERIFICATION,
                    S.CONFIRMED,
                    S.PREPARING,
                    S.OUT_FOR_DELIVERY,
                )
            )
            | Q(status=S.AWAITING_PAYMENT, reserved_until__gt=now)
        )
        .count()
    )


def _basket_product_ids(customer) -> set[int]:
    """Products this customer's basket needs (unlocked read, for lazy expiry only)."""
    ids: set[int] = set()
    for line in BasketLine.objects.filter(basket__user=customer).select_related("meal_kit"):
        if line.product_id:
            ids.add(line.product_id)
        else:
            ids.update(line.meal_kit.items.values_list("product_id", flat=True))
    return ids


def _slot_field(zone: DeliveryZone, slot_id) -> DeliverySlot | None:
    if zone.mode == DeliveryZone.Mode.FAST:
        if slot_id is not None:
            raise field_error("slot", "Fast delivery has no slots; leave the slot empty.")
        return None
    if slot_id is None:
        raise field_error("slot", "Choose a delivery slot.")
    slot = DeliverySlot.objects.filter(zone=zone, public_id=slot_id).first()
    if slot is None:
        raise field_error("slot", "Choose one of the slots offered for this address.")
    return slot


def _payment_allowed(store: StoreSettings, timing: str) -> bool:
    if timing == Order.PaymentTiming.PAY_NOW:
        return store.allow_pay_now
    return store.allow_pay_on_delivery


def _slot_problem(slot: DeliverySlot) -> tuple[DeliverySlot | None, _Problem | None]:
    """Lock the slot row (last in the lock order) and check it again. Returns the
    locked row, so the order's slot times are copied from it (review DB L-3). The time is read
    after the lock, so a request that waited past the cut-off is refused."""
    locked = DeliverySlot.objects.select_for_update().filter(pk=slot.pk).first()
    now = timezone.now()
    if locked is None or not locked.is_active or locked.cutoff_at <= now:  # removed meanwhile
        return locked, _Problem(
            409, "slot_unavailable", "This delivery slot is no longer offered. Choose another."
        )
    taken = Order.objects.filter(slot=locked).filter(active_orders_q(now, prefix="")).count()
    if taken >= locked.capacity:
        return locked, _Problem(409, "slot_full", "This delivery slot is now full. Choose another.")
    return locked, None


def _refuse(problem: _Problem, totals: _Totals):
    raise CheckoutError(
        problem.status,
        problem.code,
        problem.message,
        {**problem.extensions, "totals": totals.as_dict()},
    )


def _create_order(
    *, customer, idempotency_key, request_hash, data, address, zone, slot, totals, store, now
) -> Order:
    pay_now = data["payment_timing"] == Order.PaymentTiming.PAY_NOW
    fields = {
        "customer": customer,
        "status": S.AWAITING_PAYMENT if pay_now else S.CONFIRMED,
        "payment_timing": data["payment_timing"],
        "reserved_until": now + timedelta(minutes=store.payment_hold_minutes) if pay_now else None,
        "address": address,
        "address_label": address.label,
        "address_text": address.address_text,
        "address_landmark": address.landmark,
        "latitude": address.latitude,
        "longitude": address.longitude,
        "zone": zone,
        "delivery_mode": zone.mode,
        "slot": slot,
        "slot_starts_at": slot.starts_at if slot else None,
        "slot_ends_at": slot.ends_at if slot else None,
        # The fast zone's own estimate, copied (no Google call while placing).
        "eta_min_minutes": zone.eta_min_minutes if slot is None else None,
        "eta_max_minutes": zone.eta_max_minutes if slot is None else None,
        "subtotal_kes": totals.subtotal_kes,
        "kit_savings_kes": totals.kit_savings_kes,
        "delivery_fee_kes": totals.delivery_fee_kes,
        "total_kes": totals.total_kes,
        "idempotency_key": idempotency_key,
        "request_hash": request_hash,
    }
    for _attempt in range(REFERENCE_ATTEMPTS):
        try:
            with transaction.atomic():  # savepoint: a collision does not end the outer one
                return Order.objects.create(reference=new_reference(), **fields)
        except IntegrityError as exc:
            if _constraint(exc) != REFERENCE_CONSTRAINT:
                raise
    raise RuntimeError("Could not make a unique order reference")  # ~never: 40 random bits


def _write_lines(order: Order, lines: list[_Line]) -> None:
    OrderLine.objects.bulk_create(
        [
            OrderLine(
                order=order,
                position=position,
                kind=line.kind,
                product=line.item if line.kind == "product" else None,
                meal_kit=line.item if line.kind == "meal_kit" else None,
                slug=line.item.slug,
                name_en=line.item.name_en,
                name_sw=line.item.name_sw or "",
                unit_price_kes=line.unit_price_kes,
                quantity=line.quantity,
                line_total_kes=line.unit_price_kes * line.quantity,
                kit_saving_kes=line.kit_saving_kes * line.quantity,
                parts=[
                    {
                        "slug": product.slug,
                        "name_en": product.name_en,
                        "name_sw": product.name_sw or None,
                        "quantity": per_item,
                    }
                    for product, per_item in line.parts
                ]
                if line.kind == "meal_kit"
                else [],
            )
            for position, line in enumerate(lines, start=1)
        ]
    )


def _reserve(order: Order, lines: list[_Line], levels: dict[int, Any]) -> None:
    """One reservation per product (kits count their parts), in product-id order;
    stock is taken from the rows locked above."""
    units: dict[int, int] = defaultdict(int)
    products: dict[int, Product] = {}
    for line in lines:
        for product, per_item in line.parts:
            units[product.pk] += per_item * line.quantity
            products[product.pk] = product
    for product_id in sorted(units):
        reservation = OrderReservation.objects.create(
            order=order, product=products[product_id], quantity=units[product_id]
        )
        stock.take_for_reservation(reservation, levels[product_id])

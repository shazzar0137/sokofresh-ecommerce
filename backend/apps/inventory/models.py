"""Inventory: today's sellable stock per product and an append-only history.

Backend analysis §2.2 (approved) and B-7: staff adjust stock at any time during
the day. Every change goes through ``apps.inventory.services`` so that a
``StockMovement`` is always written in the same transaction. PostgreSQL refuses
negative stock (CHECK) and refuses edits or deletes of history rows (trigger in
migration 0002). Checkout reservations arrive in Phase 6.
"""

from django.conf import settings
from django.core.validators import MaxValueValidator
from django.db import models
from django.db.models import Q

# "Only N left" shows the exact number, so the threshold is capped: a typo such
# as 5000 would otherwise publish exact stock all the time (review SEC-9).
MAX_LOW_STOCK_THRESHOLD = 50


class StockLevel(models.Model):
    product = models.OneToOneField(
        "catalogue.Product", on_delete=models.CASCADE, related_name="stock_level"
    )
    quantity_available = models.PositiveIntegerField(
        default=0, help_text="Sellable now. Change it with the adjustment fields, not directly."
    )
    low_stock_threshold = models.PositiveSmallIntegerField(
        null=True,
        blank=True,
        validators=[MaxValueValidator(MAX_LOW_STOCK_THRESHOLD)],
        help_text=(
            'Show "only N left" at or below this number. Empty: use the store default '
            "(Store settings)."
        ),
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity_available__gte=0), name="inventory_stocklevel_not_negative"
            ),
            models.CheckConstraint(
                condition=Q(low_stock_threshold__isnull=True)
                | Q(low_stock_threshold__lte=MAX_LOW_STOCK_THRESHOLD),
                name="inventory_stocklevel_threshold_max",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.product}: {self.quantity_available}"

    def save(self, *args, **kwargs) -> None:
        # A plain save() of an existing row must not write quantity_available: the
        # instance may be stale (loaded before someone else changed the stock), and
        # every quantity change must write a movement. Only apps.inventory.services
        # writes it, by naming it in update_fields.
        if not self._state.adding and kwargs.get("update_fields") is None:
            kwargs["update_fields"] = ["low_stock_threshold", "updated_at"]
        super().save(*args, **kwargs)


class StockMovement(models.Model):
    """One change to a product's stock. Never edited or deleted."""

    class Reason(models.TextChoices):
        DAILY_SET = "daily_set", "Stock count set"
        ADJUSTMENT = "adjustment", "Adjustment"
        # Used from Phase 6 (orders):
        ORDER_RESERVED = "order_reserved", "Reserved by an order"
        ORDER_CANCELLED = "order_cancelled", "Order cancelled"
        ORDER_EXPIRED = "order_expired", "Order expired (not paid in time)"
        RETURNED = "returned", "Returned"

    # No separate index: stockmovement_product_idx starts with product_id (DB-6).
    product = models.ForeignKey(
        "catalogue.Product",
        on_delete=models.PROTECT,
        related_name="stock_movements",
        db_index=False,
    )
    change = models.IntegerField(help_text="Positive adds stock, negative removes it.")
    quantity_after = models.PositiveIntegerField()
    reason = models.CharField(max_length=20, choices=Reason.choices)
    note = models.CharField(max_length=200, blank=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="+",
        help_text="Staff user who made the change; empty for system changes.",
    )
    # Phase 6: the order reservation an order_reserved / order_cancelled /
    # order_expired movement belongs to (A-2).
    reservation = models.ForeignKey(
        "orders.OrderReservation",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="movements",
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=False)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["product", "-created_at"], name="stockmovement_product_idx"),
            # Newest-first history list in admin (PERF-4).
            models.Index(fields=["-created_at", "-id"], name="stockmovement_recent_idx"),
        ]
        constraints = [
            models.CheckConstraint(condition=~Q(change=0), name="inventory_movement_change_not_0"),
            models.CheckConstraint(
                condition=Q(quantity_after__gte=0), name="inventory_movement_after_not_negative"
            ),
            models.CheckConstraint(
                condition=Q(
                    reason__in=[
                        "daily_set",
                        "adjustment",
                        "order_reserved",
                        "order_cancelled",
                        "order_expired",
                        "returned",
                    ]
                ),
                name="inventory_movement_reason_valid",
            ),
            # Order movements always name their reservation; others never do.
            models.CheckConstraint(
                condition=(
                    Q(reason__in=["order_reserved", "order_cancelled", "order_expired"])
                    & Q(reservation__isnull=False)
                )
                | (
                    ~Q(reason__in=["order_reserved", "order_cancelled", "order_expired"])
                    & Q(reservation__isnull=True)
                ),
                name="inventory_movement_reservation_matches_reason",
            ),
            # Reserving takes stock away; releasing gives it back (a reversed sign
            # would silently take it twice).
            models.CheckConstraint(
                condition=~Q(reason="order_reserved") | Q(change__lt=0),
                name="inventory_movement_reserve_is_negative",
            ),
            models.CheckConstraint(
                condition=~Q(reason__in=["order_cancelled", "order_expired"]) | Q(change__gt=0),
                name="inventory_movement_release_is_positive",
            ),
            # A-2: stock comes back at most once per reservation, even after a bug.
            models.UniqueConstraint(
                fields=["reservation"],
                condition=Q(reason__in=["order_cancelled", "order_expired"]),
                name="inventory_movement_one_release_per_reservation",
            ),
            # And is taken at most once.
            models.UniqueConstraint(
                fields=["reservation"],
                condition=Q(reason="order_reserved"),
                name="inventory_movement_one_reserve_per_reservation",
            ),
        ]

    def __str__(self) -> str:
        sign = "+" if self.change > 0 else ""
        return f"{self.product}: {sign}{self.change} → {self.quantity_after}"

    def save(self, *args, **kwargs) -> None:
        if not self._state.adding:
            raise ValueError("Stock movements are history and cannot be changed.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("Stock movements are history and cannot be deleted.")

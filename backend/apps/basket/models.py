"""Server basket (Phase 5, ADR-0011 item 1, backend analysis §2.4).

One basket per signed-in customer, or one per guest session (the session holds
the basket's ``guest_token``, so the basket survives the session-key change at
sign-in). A line is a product **or** a meal kit with a quantity.

Prices are not stored as authoritative: ``price_seen_kes`` is only the price the
customer last saw, kept to detect a change (``price_changed`` warning). Every
read uses today's price and stock (``apps.basket.services``). No stock is
reserved in Phase 5 (reservation happens at checkout, Phase 6).

Database rules: exactly one owner per basket, one basket per user and per guest
token, exactly one item per line, quantity 1–99, one line per item per basket,
and at most 50 lines per basket (trigger in migration 0002).
"""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

MAX_QUANTITY = 99
MAX_LINES = 50


class Basket(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="basket",
    )
    # Random value stored in the guest's Django session (never the session key).
    guest_token = models.UUIDField(null=True, blank=True, unique=True, editable=False)
    zone = models.ForeignKey(
        "delivery.DeliveryZone",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        help_text="Delivery area chosen by the customer (fee and free-delivery progress).",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    # Changes on every basket write (lines or zone): "newest basket" at sign-in
    # and the 30-day guest purge both use it.
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(Q(user__isnull=False) & Q(guest_token__isnull=True))
                | (Q(user__isnull=True) & Q(guest_token__isnull=False)),
                name="basket_owner_user_xor_guest",
            ),
        ]

    def __str__(self) -> str:
        return f"Basket {str(self.public_id)[:8]} ({'customer' if self.user_id else 'guest'})"


class BasketLine(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    basket = models.ForeignKey(Basket, on_delete=models.CASCADE, related_name="lines")
    product = models.ForeignKey(
        "catalogue.Product", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    meal_kit = models.ForeignKey(
        "catalogue.MealKit", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    quantity = models.PositiveSmallIntegerField()
    # Comparison snapshot only (see module docstring).
    price_seen_kes = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.CheckConstraint(
                condition=(Q(product__isnull=False) & Q(meal_kit__isnull=True))
                | (Q(product__isnull=True) & Q(meal_kit__isnull=False)),
                name="basket_line_product_xor_kit",
            ),
            models.CheckConstraint(
                condition=Q(quantity__gte=1) & Q(quantity__lte=MAX_QUANTITY),
                name="basket_line_quantity_1_99",
            ),
            models.CheckConstraint(
                condition=Q(price_seen_kes__gt=0), name="basket_line_price_seen_gt_0"
            ),
            models.UniqueConstraint(
                fields=["basket", "product"],
                condition=Q(product__isnull=False),
                name="basket_line_unique_product",
            ),
            models.UniqueConstraint(
                fields=["basket", "meal_kit"],
                condition=Q(meal_kit__isnull=False),
                name="basket_line_unique_kit",
            ),
        ]

    def __str__(self) -> str:
        item = self.product or self.meal_kit
        return f"{self.quantity} × {item}"

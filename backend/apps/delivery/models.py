"""Delivery zones (Phase 4: read-only list for the zone picker; no maps).

B-8: coverage is Nairobi County plus Kiambu, Kajiado and Machakos. B-14: a
zone holds fees and naming; its mode (fast / slots) can be set per zone by
staff. Phase 6 adds customers' saved addresses (pin checked against the zone,
A-4) and delivery slots with cut-offs; riders arrive in Phase 7.
"""

import uuid

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.utils import timezone

from apps.core.models import SLUG_REGEX, slug_validator


class DeliveryZone(models.Model):
    class Mode(models.TextChoices):
        FAST = "fast", "Fast (same day, estimated arrival)"
        SLOTS = "slots", "Time slots"

    class County(models.TextChoices):
        NAIROBI = "nairobi", "Nairobi"
        KIAMBU = "kiambu", "Kiambu"
        KAJIADO = "kajiado", "Kajiado"
        MACHAKOS = "machakos", "Machakos"

    slug = models.SlugField(
        max_length=80,
        unique=True,
        validators=[slug_validator],
        help_text="Web-address name. Do not change it once live.",
    )
    name = models.CharField(max_length=80, help_text='e.g. "Kilimani".')
    county = models.CharField(max_length=20, choices=County.choices)
    coverage_description = models.CharField(
        max_length=240,
        blank=True,
        help_text='Areas covered, shown to customers, e.g. "Kilimani, Kileleshwa, Lavington".',
    )
    mode = models.CharField(max_length=10, choices=Mode.choices, default=Mode.SLOTS)
    fee_kes = models.PositiveIntegerField("delivery fee (KES)")
    free_delivery_threshold_kes = models.PositiveIntegerField(
        "free delivery from (KES)",
        null=True,
        blank=True,
        help_text="Empty: use the store default.",
    )
    eta_min_minutes = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1)], help_text="Fast zones only."
    )
    eta_max_minutes = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1)]
    )
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=False, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("sort_order", "name")
        constraints = [
            models.CheckConstraint(
                condition=Q(slug__regex=SLUG_REGEX), name="delivery_zone_slug_format"
            ),
            models.CheckConstraint(condition=~Q(name=""), name="delivery_zone_name_set"),
            models.CheckConstraint(
                condition=Q(county__in=["nairobi", "kiambu", "kajiado", "machakos"]),
                name="delivery_zone_county_valid",
            ),
            models.CheckConstraint(
                condition=Q(mode__in=["fast", "slots"]), name="delivery_zone_mode_valid"
            ),
            models.CheckConstraint(
                condition=Q(free_delivery_threshold_kes__isnull=True)
                | Q(free_delivery_threshold_kes__gt=0),
                name="delivery_zone_free_delivery_gt_0",
            ),
            # ETA: both or neither, positive, min <= max.
            models.CheckConstraint(
                condition=(Q(eta_min_minutes__isnull=True) & Q(eta_max_minutes__isnull=True))
                | (
                    Q(eta_min_minutes__isnull=False)
                    & Q(eta_max_minutes__isnull=False)
                    & Q(eta_min_minutes__gt=0)
                    & Q(eta_max_minutes__gte=F("eta_min_minutes"))
                ),
                name="delivery_zone_eta_range_valid",
            ),
            # Slot zones show slots, not an arrival estimate (review DB-4 / ARC-12).
            models.CheckConstraint(
                condition=Q(mode="fast") | Q(eta_min_minutes__isnull=True),
                name="delivery_zone_eta_only_fast",
            ),
        ]

    def __str__(self) -> str:
        return self.name

    def effective_free_delivery_threshold(self, store_default: int | None) -> int | None:
        """Backend analysis §2.3 rule 3: the zone's own threshold, else the store's."""
        if self.free_delivery_threshold_kes is not None:
            return self.free_delivery_threshold_kes
        return store_default

    def clean(self) -> None:
        from django.core.exceptions import ValidationError

        super().clean()
        if self.mode == self.Mode.SLOTS and self.eta_min_minutes is not None:
            raise ValidationError({"eta_min_minutes": "Leave the estimate empty for slot zones."})
        if (self.eta_min_minutes is None) != (self.eta_max_minutes is None):
            raise ValidationError({"eta_max_minutes": "Enter both ETA values, or neither."})
        if (
            self.eta_min_minutes is not None
            and self.eta_max_minutes is not None
            and self.eta_max_minutes < self.eta_min_minutes
        ):
            raise ValidationError({"eta_max_minutes": "The maximum must not be below the minimum."})


# --- Phase 6: saved addresses and delivery slots ---------------------------------------

COUNTIES = ["nairobi", "kiambu", "kajiado", "machakos"]
MAX_ADDRESSES_PER_CUSTOMER = 20


class Address(models.Model):
    """A customer's delivery address with a confirmed map pin (A-4, ADR-0013).

    ``county`` is our zone's county, stored once the pin check passed; Google's
    answer is only a temporary check and is not kept. Orders copy what they need,
    so editing or deleting an address never changes a placed order.
    """

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="addresses"
    )
    label = models.CharField(max_length=40, blank=True)
    address_text = models.CharField(max_length=240)
    landmark = models.CharField(max_length=240, blank=True)
    latitude = models.DecimalField(max_digits=9, decimal_places=6)
    longitude = models.DecimalField(max_digits=9, decimal_places=6)
    place_id = models.CharField(max_length=300, blank=True)  # "" = none (API: null)
    zone = models.ForeignKey(DeliveryZone, on_delete=models.PROTECT, related_name="addresses")
    county = models.CharField(max_length=20, choices=DeliveryZone.County.choices)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [models.Index(fields=["customer", "-created_at"], name="address_customer_idx")]
        constraints = [
            models.CheckConstraint(condition=~Q(address_text=""), name="address_text_set"),
            models.CheckConstraint(
                condition=Q(latitude__gte=-90) & Q(latitude__lte=90), name="address_latitude_range"
            ),
            models.CheckConstraint(
                condition=Q(longitude__gte=-180) & Q(longitude__lte=180),
                name="address_longitude_range",
            ),
            models.CheckConstraint(condition=Q(county__in=COUNTIES), name="address_county_valid"),
        ]

    def __str__(self) -> str:
        # Never the address itself: admin pages (such as deleting a zone) list related
        # objects by this text, and staff see addresses only through orders (D-098).
        return f"Saved address {self.public_id}"


class DeliverySlot(models.Model):
    """A delivery window of a slot zone, managed in admin (Q-6). Customers see only
    whether it can be booked; capacity counts active orders at placement."""

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    zone = models.ForeignKey(DeliveryZone, on_delete=models.PROTECT, related_name="slots")
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    cutoff_at = models.DateTimeField(help_text="Orders for this slot close at this time.")
    capacity = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1)], help_text="Most orders this slot can take."
    )
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=False, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("starts_at", "id")
        indexes = [models.Index(fields=["zone", "starts_at"], name="slot_zone_start_idx")]
        constraints = [
            models.UniqueConstraint(fields=["zone", "starts_at"], name="slot_unique_zone_start"),
            models.CheckConstraint(
                condition=Q(ends_at__gt=F("starts_at")), name="slot_ends_after_start"
            ),
            models.CheckConstraint(
                condition=Q(cutoff_at__lte=F("starts_at")), name="slot_cutoff_not_after_start"
            ),
            models.CheckConstraint(condition=Q(capacity__gte=1), name="slot_capacity_positive"),
        ]

    def __str__(self) -> str:
        local = timezone.localtime(self.starts_at)
        return f"{self.zone} {local:%a %d %b %H:%M}"

    def clean(self) -> None:
        from django.core.exceptions import ValidationError

        super().clean()
        if self.zone_id and self.zone.mode != DeliveryZone.Mode.SLOTS:
            raise ValidationError({"zone": "Slots belong to slot zones; this is a fast zone."})
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValidationError({"ends_at": "The slot must end after it starts."})
        if self.starts_at and self.cutoff_at and self.cutoff_at > self.starts_at:
            raise ValidationError({"cutoff_at": "The cut-off must be at or before the start."})

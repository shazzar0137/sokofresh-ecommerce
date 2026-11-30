"""Delivery zones (Phase 4: read-only list for the zone picker; no maps).

B-8: coverage is Nairobi County plus Kiambu, Kajiado and Machakos. B-14: a
zone holds fees and naming; its mode (fast / slots) can be set per zone by
staff. Slots, cut-offs, the Google-based quote and riders arrive in Phase 7.
"""

from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import F, Q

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

"""Store-wide settings, edited by staff in Django admin (one row only).

Values here are business settings the owner sets in admin. The defaults are
neutral (empty text, features off) except where the owner already approved a
value: the payment-timing switch (B-5, both allowed until the owner changes
it) and the fast-delivery radius (B-14, 42 km).
"""

from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

# A Kenyan mobile number as M-Pesa shows it: 10 digits, 07… or 01….
POCHI_NUMBER_PATTERN = r"^0[17][0-9]{8}$"


class StoreSettings(models.Model):
    # Always True and unique: the table can hold only one row.
    singleton = models.BooleanField(default=True, unique=True, editable=False)

    # Store information
    store_name = models.CharField(max_length=80, default="SokoFresh")
    tagline = models.CharField(max_length=160, blank=True)
    support_phone = models.CharField(max_length=20, blank=True)
    whatsapp_phone = models.CharField(max_length=20, blank=True)
    support_email = models.EmailField(blank=True)
    opening_hours = models.CharField(
        max_length=200, blank=True, help_text='Shown to customers, e.g. "Mon–Sat 7am–8pm".'
    )

    # Homepage messaging
    announcement_text = models.CharField(
        max_length=160, blank=True, help_text="Short message in the bar at the top of every page."
    )
    announcement_is_active = models.BooleanField(default=False)
    hero_heading = models.CharField(max_length=120, blank=True)
    hero_subheading = models.CharField(max_length=240, blank=True)

    # Delivery and stock
    free_delivery_threshold_kes = models.PositiveIntegerField(
        "free delivery from (KES)",
        null=True,
        blank=True,
        help_text="Orders at or above this subtotal get free delivery. Empty: no free delivery.",
    )
    low_stock_threshold = models.PositiveSmallIntegerField(
        default=0,
        validators=[MaxValueValidator(50)],
        help_text='Show "only N left" at or below this stock. 0 turns the note off. '
        "Products can override it.",
    )
    dispatch_latitude = models.DecimalField(
        max_digits=9,
        decimal_places=6,
        null=True,
        blank=True,
        validators=[MinValueValidator(-90), MaxValueValidator(90)],
        help_text="Dispatch point (B-14). Not shown to customers.",
    )
    dispatch_longitude = models.DecimalField(
        max_digits=9,
        decimal_places=6,
        null=True,
        blank=True,
        validators=[MinValueValidator(-180), MaxValueValidator(180)],
    )
    fast_radius_km = models.PositiveSmallIntegerField(
        default=42,
        validators=[MinValueValidator(1), MaxValueValidator(200)],
        help_text="Pins within this distance of the dispatch point get fast delivery (B-14).",
    )

    # Payment timing (B-5): affects new orders only.
    allow_pay_now = models.BooleanField(default=True, help_text="Customers may pay at checkout.")
    allow_pay_on_delivery = models.BooleanField(
        default=True, help_text="Customers may pay when the order arrives."
    )
    # A-1 (owner, D-093): how long an unpaid pay-now order holds its stock.
    payment_hold_minutes = models.PositiveSmallIntegerField(
        default=30,
        validators=[MinValueValidator(10), MaxValueValidator(120)],
        help_text="Pay now: minutes an unpaid order holds its stock before it expires (10–120). "
        "Pay-on-delivery orders hold stock until delivered or cancelled.",
    )
    # D-098 (owner, KI-044): open orders one customer may have at once.
    max_open_orders = models.PositiveSmallIntegerField(
        default=5,
        validators=[MinValueValidator(1), MaxValueValidator(20)],
        help_text="Open orders one customer may have at once (1–20): waiting for payment, "
        "confirmed, being prepared or out for delivery. Stops one account holding the "
        "stock and slot places.",
    )

    # Phase 7 B1 (ADR-0012, plan §5, D-107): the Pochi la Biashara number customers
    # pay, used only for online orders. Only the superuser may change it (admin);
    # every change is in the audit log, and staff see when it last changed.
    pochi_number = models.CharField(
        max_length=10,
        blank=True,
        validators=[RegexValidator(POCHI_NUMBER_PATTERN, "10 digits, starting 07 or 01.")],
        help_text="The Pochi la Biashara number customers pay (10 digits, e.g. 07…), used only "
        "for online orders. Empty: Pay now shows no payment details.",
    )
    pochi_name = models.CharField(
        max_length=60, blank=True, help_text="The name M-Pesa shows for that number."
    )
    pochi_changed_at = models.DateTimeField(null=True, blank=True, editable=False)

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "store settings"
        verbose_name_plural = "store settings"
        constraints = [
            models.CheckConstraint(condition=Q(singleton=True), name="store_settings_singleton"),
            models.CheckConstraint(
                condition=Q(allow_pay_now=True) | Q(allow_pay_on_delivery=True),
                name="store_settings_a_payment_timing",
            ),
            models.CheckConstraint(
                condition=Q(fast_radius_km__gte=1) & Q(fast_radius_km__lte=200),
                name="store_settings_fast_radius_range",
            ),
            models.CheckConstraint(
                condition=Q(payment_hold_minutes__gte=10) & Q(payment_hold_minutes__lte=120),
                name="store_settings_payment_hold_range",
            ),
            models.CheckConstraint(
                condition=Q(max_open_orders__gte=1) & Q(max_open_orders__lte=20),
                name="store_settings_max_open_orders_range",
            ),
            models.CheckConstraint(
                condition=(Q(dispatch_latitude__isnull=True) & Q(dispatch_longitude__isnull=True))
                | (
                    Q(dispatch_latitude__isnull=False)
                    & Q(dispatch_longitude__isnull=False)
                    & Q(dispatch_latitude__gte=-90)
                    & Q(dispatch_latitude__lte=90)
                    & Q(dispatch_longitude__gte=-180)
                    & Q(dispatch_longitude__lte=180)
                ),
                name="store_settings_dispatch_point_valid",
            ),
            models.CheckConstraint(
                condition=Q(free_delivery_threshold_kes__isnull=True)
                | Q(free_delivery_threshold_kes__gt=0),
                name="store_settings_free_delivery_gt_0",
            ),
            # Capped: "only N left" shows exact stock (review SEC-9).
            models.CheckConstraint(
                condition=Q(low_stock_threshold__lte=50), name="store_settings_low_stock_max"
            ),
            models.CheckConstraint(
                condition=Q(announcement_is_active=False) | ~Q(announcement_text__regex=r"^\s*$"),
                name="store_settings_announcement_has_text",
            ),
            models.CheckConstraint(
                condition=Q(pochi_number="") | Q(pochi_number__regex=POCHI_NUMBER_PATTERN),
                name="store_settings_pochi_number_format",
            ),
            models.CheckConstraint(
                condition=Q(pochi_number="") | ~Q(pochi_name=""),
                name="store_settings_pochi_name_with_number",
            ),
        ]

    def __str__(self) -> str:
        return "Store settings"

    def save(self, *args, **kwargs):
        """Record when the Pochi number or name changes (staff see a warning, plan §5;
        customers check the name before they pay, SEC-B1-07)."""
        previous = (
            StoreSettings.objects.filter(pk=self.pk)
            .values_list("pochi_number", "pochi_name")
            .first()
            if self.pk
            else None
        ) or ("", "")
        if (self.pochi_number, self.pochi_name) != (previous[0] or "", previous[1] or ""):
            self.pochi_changed_at = timezone.now()
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = {*kwargs["update_fields"], "pochi_changed_at"}
        super().save(*args, **kwargs)

    def clean(self) -> None:
        from django.core.exceptions import ValidationError

        super().clean()
        errors = {}
        if not (self.allow_pay_now or self.allow_pay_on_delivery):
            errors["allow_pay_on_delivery"] = "Allow at least one way to pay."
        if (self.dispatch_latitude is None) != (self.dispatch_longitude is None):
            errors["dispatch_longitude"] = "Enter both latitude and longitude, or neither."
        if self.announcement_is_active and not self.announcement_text.strip():
            errors["announcement_text"] = "Write the announcement or untick it."
        if errors:
            raise ValidationError(errors)

    @classmethod
    def load(cls) -> "StoreSettings":
        """The settings row for staff tools, created if missing (migration 0003 creates it)."""
        obj, _ = cls.objects.get_or_create(singleton=True)
        return obj

    @classmethod
    def current(cls) -> "StoreSettings":
        """Read-only: the saved settings, or unsaved defaults. Never writes (public API)."""
        return cls.objects.filter(singleton=True).first() or cls()

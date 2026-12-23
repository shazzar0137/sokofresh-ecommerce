"""Django admin for delivery zones and slots (Admin role edits, Staff can view).
Customers' saved addresses have no admin page (D-098)."""

from django.contrib import admin
from django.db.models import Count
from django.utils import timezone

from apps.core.admin_mixins import MarkAsRealMixin, SlugLockedOnChangeMixin

from .models import DeliverySlot, DeliveryZone
from .quote import active_orders_q


@admin.register(DeliveryZone)
class DeliveryZoneAdmin(MarkAsRealMixin, SlugLockedOnChangeMixin, admin.ModelAdmin):
    list_display = (
        "name",
        "county",
        "mode",
        "fee_kes",
        "free_delivery_threshold_kes",
        "eta",
        "sort_order",
        "is_active",
        "is_demo",
    )
    list_editable = ("fee_kes", "sort_order", "is_active")
    list_filter = ("county", "mode", "is_active", "is_demo")
    search_fields = ("name", "slug", "coverage_description")
    prepopulated_fields = {"slug": ("name",)}
    readonly_fields = ("is_demo", "created_at", "updated_at")
    fieldsets = (
        (
            None,
            {
                "fields": (
                    "name",
                    "slug",
                    "county",
                    "coverage_description",
                    "is_active",
                    "sort_order",
                )
            },
        ),
        ("Delivery", {"fields": ("mode", "fee_kes", "free_delivery_threshold_kes")}),
        ("Estimated arrival (fast zones)", {"fields": ("eta_min_minutes", "eta_max_minutes")}),
        ("Record", {"fields": ("is_demo", "created_at", "updated_at")}),
    )

    @admin.display(description="ETA")
    def eta(self, obj: DeliveryZone) -> str:
        if obj.eta_min_minutes is None:
            return "—"
        return f"{obj.eta_min_minutes}–{obj.eta_max_minutes} min"


@admin.register(DeliverySlot)
class DeliverySlotAdmin(MarkAsRealMixin, admin.ModelAdmin):
    """Slots and cut-offs (Admin role edits; Staff can view). Times are Nairobi
    time. A slot used by orders is switched off, never deleted."""

    list_display = (
        "zone",
        "starts_at",
        "ends_at",
        "cutoff_at",
        "capacity",
        "orders_holding",
        "is_active",
        "is_demo",
    )
    list_filter = ("zone", "is_active", "is_demo", ("starts_at", admin.DateFieldListFilter))
    list_editable = ("capacity", "is_active")
    date_hierarchy = "starts_at"
    readonly_fields = ("is_demo", "created_at", "updated_at")
    fields = (
        "zone",
        "starts_at",
        "ends_at",
        "cutoff_at",
        "capacity",
        "is_active",
        "is_demo",
        "created_at",
        "updated_at",
    )

    def formfield_for_foreignkey(self, db_field, request, **kwargs):
        if db_field.name == "zone":
            kwargs["queryset"] = DeliveryZone.objects.filter(mode=DeliveryZone.Mode.SLOTS)
        return super().formfield_for_foreignkey(db_field, request, **kwargs)

    def get_queryset(self, request):
        now = timezone.now()
        return (
            super()
            .get_queryset(request)
            .select_related("zone")
            .annotate(holding=Count("orders", filter=active_orders_q(now)))
        )

    @admin.display(description="Orders holding a place", ordering="holding")
    def orders_holding(self, obj) -> int:
        return obj.holding

    def has_delete_permission(self, request, obj=None) -> bool:
        return False  # switch a slot off instead (orders point at it)


# No admin page for customers' saved addresses (D-098, KI-045): staff see the
# address copied onto each order (orders admin, with a map link).

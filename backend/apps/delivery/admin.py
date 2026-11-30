"""Django admin for delivery zones (Admin role edits, Staff can view)."""

from django.contrib import admin

from apps.core.admin_mixins import MarkAsRealMixin, SlugLockedOnChangeMixin

from .models import DeliveryZone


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

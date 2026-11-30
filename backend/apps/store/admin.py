"""Django admin for store settings (one row; Admin role edits, Staff can view)."""

from django.contrib import admin
from django.http import HttpResponseRedirect
from django.urls import reverse

from .models import StoreSettings


@admin.register(StoreSettings)
class StoreSettingsAdmin(admin.ModelAdmin):
    readonly_fields = ("updated_at",)
    fieldsets = (
        (
            "Store information (shown on the website)",
            {
                "fields": (
                    "store_name",
                    "tagline",
                    "support_phone",
                    "whatsapp_phone",
                    "support_email",
                    "opening_hours",
                )
            },
        ),
        (
            "Homepage messages",
            {
                "fields": (
                    "announcement_is_active",
                    "announcement_text",
                    "hero_heading",
                    "hero_subheading",
                )
            },
        ),
        (
            "Delivery",
            {
                "fields": (
                    "free_delivery_threshold_kes",
                    "fast_radius_km",
                    "dispatch_latitude",
                    "dispatch_longitude",
                )
            },
        ),
        ("Stock", {"fields": ("low_stock_threshold",)}),
        (
            "Payment timing (new orders only)",
            {"fields": ("allow_pay_now", "allow_pay_on_delivery")},
        ),
        ("Record", {"fields": ("updated_at",)}),
    )

    def has_add_permission(self, request) -> bool:
        return False  # The single row is created automatically.

    def has_delete_permission(self, request, obj=None) -> bool:
        return False

    def changelist_view(self, request, extra_context=None):
        # There is only one row: go straight to it.
        settings_row = StoreSettings.load()
        return HttpResponseRedirect(
            reverse("admin:store_storesettings_change", args=[settings_row.pk])
        )

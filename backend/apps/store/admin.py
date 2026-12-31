"""Django admin for store settings (one row; Admin role edits, Staff can view)."""

from auditlog.admin import LogEntryAdmin as _AuditlogLogEntryAdmin
from auditlog.models import LogEntry
from django.contrib import admin
from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import PermissionDenied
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
            {
                "fields": (
                    "allow_pay_now",
                    "allow_pay_on_delivery",
                    "payment_hold_minutes",
                    "max_open_orders",
                )
            },
        ),
        (
            "Payments: Pochi la Biashara (only the superuser can change these)",
            {
                "fields": ("pochi_number", "pochi_name", "pochi_changed_at"),
                "description": "Used only for online orders (D-107). Every change is in the "
                "audit log, and staff see a warning on the payment list for 7 days.",
            },
        ),
        ("Record", {"fields": ("updated_at",)}),
    )

    POCHI_FIELDS = ("pochi_number", "pochi_name")

    def get_readonly_fields(self, request, obj=None):
        readonly = [*super().get_readonly_fields(request, obj), "pochi_changed_at"]
        if not request.user.is_superuser:  # P7-6, plan §5
            readonly += list(self.POCHI_FIELDS)
        return readonly

    def has_add_permission(self, request) -> bool:
        return False  # The single row is created automatically.

    def has_delete_permission(self, request, obj=None) -> bool:
        return False

    def changelist_view(self, request, extra_context=None):
        # There is only one row: go straight to it (after the normal permission check).
        if not self.has_view_or_change_permission(request):
            raise PermissionDenied
        settings_row = StoreSettings.load()
        return HttpResponseRedirect(
            reverse("admin:store_storesettings_change", args=[settings_row.pk])
        )


# --- Audit log: each staff member sees only the history of what they may view ---


class LogEntryAdmin(_AuditlogLogEntryAdmin):
    """Review SEC-7: ``view_logentry`` alone must not show every model's history.

    If an audited model is added later (orders, payments), Staff see its history
    only if they may view that model.

    Search: django-auditlog searches ``actor__first_name`` / ``last_name``, which
    the SokoFresh user model does not have, so every search gave HTTP 500
    (integration review BSEC-5). Search the fields that exist instead.
    """

    search_fields = ["object_repr", "changes_text", "actor__full_name", "actor__phone"]

    def get_queryset(self, request):
        queryset = super().get_queryset(request)
        if request.user.is_superuser:
            return queryset
        allowed = [
            content_type.pk
            for content_type in ContentType.objects.filter(
                pk__in=queryset.values("content_type").distinct()
            )
            if (content_type.app_label, content_type.model) in AUDIT_ALWAYS_VISIBLE
            or request.user.has_perm(f"{content_type.app_label}.view_{content_type.model}")
        ]
        return queryset.filter(content_type__in=allowed)


# Saved addresses have no admin page and no view permission (D-098), but their
# audit entries hold only actor, time, action and the address id (KI-041), so
# anyone who may open the audit log sees them.
AUDIT_ALWAYS_VISIBLE = {("delivery", "address")}

admin.site.unregister(LogEntry)
admin.site.register(LogEntry, LogEntryAdmin)

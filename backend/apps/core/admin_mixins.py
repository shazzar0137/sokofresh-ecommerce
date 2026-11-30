"""Shared Django admin helpers."""

from django.contrib import admin


class SlugLockedOnChangeMixin:
    """The slug is typed (or filled from the name) once, then read-only (D-018)."""

    def get_readonly_fields(self, request, obj=None):
        fields = tuple(super().get_readonly_fields(request, obj))
        return (*fields, "slug") if obj is not None else fields

    def get_prepopulated_fields(self, request, obj=None):
        return {} if obj is not None else dict(self.prepopulated_fields)


class MarkAsRealMixin:
    """Admin action: a demo row the shop decides to keep becomes real data."""

    actions = ("mark_as_real",)

    @admin.action(description="Keep as real data (remove the demo mark)", permissions=["change"])
    def mark_as_real(self, request, queryset):
        # Row by row with save(), so the audit log records each change (RR-3).
        rows = list(queryset.filter(is_demo=True))
        for row in rows:
            row.is_demo = False
            row.save(update_fields=["is_demo", "updated_at"])
            self.log_change(request, row, [{"changed": {"fields": ["Is demo"]}}])
        self.message_user(request, f"{len(rows)} row(s) are now real data, not demo.")

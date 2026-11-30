"""Shared Django admin helpers."""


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

    def mark_as_real(self, request, queryset):
        count = queryset.filter(is_demo=True).update(is_demo=False)
        self.message_user(request, f"{count} row(s) are now real data, not demo.")

    mark_as_real.short_description = "Keep as real data (remove the demo mark)"

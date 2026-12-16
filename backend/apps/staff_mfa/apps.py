"""Two-step sign-in for staff on the Django admin (D-031, D-081, KI-007)."""

from django.apps import AppConfig


class StaffMfaConfig(AppConfig):
    name = "apps.staff_mfa"
    label = "staff_mfa"
    verbose_name = "Staff two-step sign-in"
    default_auto_field = "django.db.models.BigAutoField"

"""Shared building blocks: phone helpers, error format, health check, outbound HTTP."""

from django.apps import AppConfig


class CoreConfig(AppConfig):
    name = "apps.core"
    label = "core"
    verbose_name = "Core"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        from . import checks, schema_extensions  # noqa: F401 - registers checks and extension

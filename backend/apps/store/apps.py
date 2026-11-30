"""Store settings, audit set-up, reports, admin customisation."""

from django.apps import AppConfig


class StoreConfig(AppConfig):
    name = "apps.store"
    label = "store"
    verbose_name = "Store"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        from django.db.models.signals import post_migrate

        from .audit import register_audited_models
        from .permissions import sync_role_permissions

        register_audited_models()
        # "store" is the last app in INSTALLED_APPS, so every other app's
        # permissions exist by the time its post_migrate signal is sent.
        post_migrate.connect(
            sync_role_permissions, sender=self, dispatch_uid="store_role_permissions"
        )

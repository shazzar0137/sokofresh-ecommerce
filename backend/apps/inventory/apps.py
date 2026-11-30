"""Stock levels and stock movements."""

from django.apps import AppConfig


class InventoryConfig(AppConfig):
    name = "apps.inventory"
    label = "inventory"
    verbose_name = "Inventory"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        from django.db.models.signals import post_save

        from apps.catalogue.models import Product

        from .signals import create_stock_level

        post_save.connect(create_stock_level, sender=Product, dispatch_uid="inventory_stock_level")

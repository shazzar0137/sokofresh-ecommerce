"""Categories, products, sources (farms/suppliers), images, meal kits."""

from django.apps import AppConfig


class CatalogueConfig(AppConfig):
    name = "apps.catalogue"
    label = "catalogue"
    verbose_name = "Catalogue"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        from django.db.models.signals import post_delete, pre_save

        from .models import MealKit, ProductImage
        from .signals import delete_file_after_commit, delete_replaced_meal_kit_image

        for model in (ProductImage, MealKit):
            post_delete.connect(
                delete_file_after_commit, sender=model, dispatch_uid=f"del_{model.__name__}"
            )
        pre_save.connect(
            delete_replaced_meal_kit_image, sender=MealKit, dispatch_uid="kit_img_replace"
        )

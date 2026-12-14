"""Server basket for every visitor."""

from django.apps import AppConfig


class BasketConfig(AppConfig):
    name = "apps.basket"
    label = "basket"
    verbose_name = "Basket"
    default_auto_field = "django.db.models.BigAutoField"

    def ready(self) -> None:
        from django.contrib.auth.signals import user_logged_in

        from .signals import merge_on_login

        user_logged_in.connect(merge_on_login, dispatch_uid="basket_merge_on_login")

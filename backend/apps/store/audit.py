"""Which models django-auditlog records (FR-64: staff changes to prices,
stock settings, catalogue and store settings).

Not registered: stock movements (they are already an append-only history,
B-10), stock quantities (every change writes a movement), and users (an audit
copy would keep phone numbers that D-055 clears on deletion).
"""

from auditlog.registry import auditlog

_TIMESTAMPS = ["created_at", "updated_at"]


def register_audited_models() -> None:
    from apps.catalogue.models import Category, MealKit, MealKitItem, Product, ProductImage, Source
    from apps.delivery.models import DeliverySlot, DeliveryZone
    from apps.inventory.models import StockLevel

    from .models import StoreSettings

    for model in (Category, Source, Product, ProductImage, MealKit, DeliveryZone, DeliverySlot):
        if not auditlog.contains(model):
            auditlog.register(model, exclude_fields=_TIMESTAMPS)
    if not auditlog.contains(MealKitItem):
        auditlog.register(MealKitItem)
    if not auditlog.contains(StockLevel):
        auditlog.register(StockLevel, exclude_fields=["quantity_available", "updated_at"])
    if not auditlog.contains(StoreSettings):
        auditlog.register(StoreSettings, exclude_fields=["updated_at"])

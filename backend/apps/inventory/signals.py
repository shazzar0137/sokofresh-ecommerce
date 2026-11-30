"""Every new product gets a StockLevel row at 0, so staff can adjust it at once."""

from .services import ensure_stock_level


def create_stock_level(sender, instance, created: bool, raw: bool = False, **kwargs) -> None:
    if created and not raw:
        ensure_stock_level(instance)

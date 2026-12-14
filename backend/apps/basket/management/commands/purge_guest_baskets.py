"""Delete guest baskets nobody has changed for GUEST_BASKET_MAX_IDLE_DAYS (Phase 5 plan).

Run daily (scheduler). Customer baskets are never deleted by this command.
"""

from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.basket.models import Basket


class Command(BaseCommand):
    help = "Delete idle guest baskets."

    def handle(self, *args, **options) -> None:
        cutoff = timezone.now() - timedelta(days=settings.GUEST_BASKET_MAX_IDLE_DAYS)
        idle = Basket.objects.filter(user__isnull=True, updated_at__lt=cutoff)
        count = idle.count()
        idle.delete()
        self.stdout.write(f"Deleted {count} idle guest basket(s).")

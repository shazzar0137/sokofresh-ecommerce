"""Expire pay-now orders whose payment time has ended and return their stock.

Run by hand in development; scheduled with the other housekeeping commands in
Phase 8. Safe to run twice or next to order placement's lazy expiry: each order
is expired in its own short transaction, an order someone else is handling is
skipped, and stock comes back at most once per reservation (A-2).
"""

from django.core.management.base import BaseCommand

from apps.orders import services


class Command(BaseCommand):
    help = "Expire unpaid pay-now orders whose hold has ended and return their stock."

    def handle(self, *args, **options):
        expired = services.expire_overdue()
        self.stdout.write(f"Expired {expired} unpaid order(s).")

"""Expire pay-now orders whose payment time has ended and return their stock.

Run by hand in development; scheduled with the other housekeeping commands in
Phase 8. Safe to run twice or next to order placement's lazy expiry: each order
is expired in its own short transaction, an order someone else is handling is
skipped, and stock comes back at most once per reservation (A-2).
"""

from django.core.management.base import BaseCommand, CommandError

from apps.orders import services


class Command(BaseCommand):
    help = "Expire unpaid pay-now orders whose hold has ended and return their stock."

    def handle(self, *args, **options):
        result = services.expire_overdue()
        self.stdout.write(f"Expired {result.expired} unpaid order(s).")
        if result.failed:
            # Non-zero exit so a scheduler notices; the others were still expired.
            raise CommandError(f"{result.failed} order(s) could not be expired (see the log).")

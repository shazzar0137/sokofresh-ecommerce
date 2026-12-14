"""Delete customer accounts created by a code request but never signed in to (S-1).

Run daily (scheduler). Only accounts still marked ``pending_first_sign_in`` and
older than UNVERIFIED_ACCOUNT_MAX_AGE_HOURS are deleted; staff accounts never.
Such accounts hold nothing but the phone number, so they are deleted outright
(no D-055 deletion record is needed: the owner never used the account).
"""

from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.utils import timezone


class Command(BaseCommand):
    help = "Delete never-confirmed customer accounts older than the configured age."

    def handle(self, *args, **options) -> None:
        cutoff = timezone.now() - timedelta(hours=settings.UNVERIFIED_ACCOUNT_MAX_AGE_HOURS)
        stale = get_user_model().objects.filter(
            pending_first_sign_in=True,
            is_staff=False,
            is_superuser=False,
            date_joined__lt=cutoff,
        )
        count = stale.count()
        stale.delete()
        self.stdout.write(f"Deleted {count} unconfirmed account(s).")

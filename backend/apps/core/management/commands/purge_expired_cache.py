"""Delete expired rows from the database cache table.

Django's database cache removes expired rows only when the table is over its
size limit, so without this job expired rate-limit rows pile up (re-review
finding RQA-2). Run it from host cron, e.g. hourly (ADR-0011 item 9):

    uv run python manage.py purge_expired_cache
"""

from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import connections, router
from django.utils import timezone

MAX_WINDOW_SECONDS = 86_400  # apps.core.ratelimit.parse_rate refuses longer windows


class Command(BaseCommand):
    help = "Delete expired rows from every database cache table."

    def handle(self, *args, **options) -> None:
        total = 0
        for alias, config in settings.CACHES.items():
            if config["BACKEND"] != "django.core.cache.backends.db.DatabaseCache":
                continue
            table = config["LOCATION"]
            db = router.db_for_write(None) or "default"
            connection = connections[db]
            quoted = connection.ops.quote_name(table)
            with connection.cursor() as cursor:
                # Table name comes from settings and is quoted; the time is a parameter.
                sql = f"DELETE FROM {quoted} WHERE expires < %s"  # noqa: S608
                cursor.execute(sql, [timezone.now()])
                deleted = cursor.rowcount
            total += deleted
            self.stdout.write(f"{alias}: {deleted} expired rows deleted")
        # Rate-limit windows that started more than two days ago. The longest
        # windows are one day (daily SMS budget, per-number daily code limit);
        # deleting a live window would reset its count (Phase 5 review).
        from apps.core.models import RateLimitCounter

        old = RateLimitCounter.objects.filter(
            window_start__lt=timezone.now() - timedelta(seconds=MAX_WINDOW_SECONDS * 2)
        )
        counters = old.delete()[0]
        self.stdout.write(f"rate limits: {counters} old counters deleted")
        total += counters
        self.stdout.write(self.style.SUCCESS(f"Done: {total} expired rows deleted"))

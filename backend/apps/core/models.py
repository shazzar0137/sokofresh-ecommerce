"""Small building blocks shared by several apps (no tables of their own)."""

from django.core.validators import RegexValidator
from django.db import models

# Lowercase letters, digits and single hyphens: "maziwa-mayai".
SLUG_REGEX = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"
slug_validator = RegexValidator(
    SLUG_REGEX, "Use lowercase letters, numbers and single hyphens, e.g. maziwa-mayai."
)


class TimeStampedModel(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class RateLimitCounter(models.Model):
    """One fixed-window request counter (apps/core/public_api.py).

    Incremented with a single atomic ``INSERT ... ON CONFLICT DO UPDATE``, so
    parallel requests cannot overwrite each other's count (review SEC-1/PERF-3).
    Old windows are deleted by ``purge_expired_cache``.
    """

    key = models.CharField(max_length=200)
    window_start = models.DateTimeField()
    count = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["key", "window_start"], name="core_ratelimit_unique"),
        ]
        indexes = [models.Index(fields=["window_start"], name="core_ratelimit_window_idx")]

    def __str__(self) -> str:
        return f"{self.key} @ {self.window_start:%H:%M}: {self.count}"

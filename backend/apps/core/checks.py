"""Start-up checks: every configured rate limit must parse (Phase 5 review).

A bad value from the environment (e.g. ``DJANGO_LOGIN_CODE_LIMIT_PHONE=3/0s``)
would otherwise surface as a 500 on every request that uses it.
"""

from django.conf import settings
from django.core.checks import Error, register


@register()
def check_rate_limits(app_configs=None, **kwargs) -> list[Error]:
    from .ratelimit import parse_rate

    rates = {
        **{
            f"REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']['{k}']": v
            for k, v in settings.REST_FRAMEWORK.get("DEFAULT_THROTTLE_RATES", {}).items()
        },
        **{f"LOGIN_CODE_RATE_LIMITS['{k}']": v for k, v in settings.LOGIN_CODE_RATE_LIMITS.items()},
    }
    errors = []
    for name, rate in rates.items():
        try:
            parse_rate(rate)
        except (TypeError, ValueError) as exc:
            errors.append(Error(f"{name}: {exc}", id="sokofresh.E001"))
    return errors

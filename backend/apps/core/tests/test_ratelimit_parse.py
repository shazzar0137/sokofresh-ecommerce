"""parse_rate and the start-up check for configured rates (Phase 5 review L2)."""

import pytest

from apps.core.checks import check_rate_limits
from apps.core.ratelimit import parse_rate


@pytest.mark.parametrize(
    ("rate", "expected"),
    [
        ("30/min", (30, 60)),
        ("120/m", (120, 60)),
        ("3/600s", (3, 600)),
        ("3/10m", (3, 600)),
        ("10/day", (10, 86_400)),
        ("5/h", (5, 3600)),
        (" 6000/min ", (6000, 60)),
    ],
)
def test_valid_rates(rate, expected):
    assert parse_rate(rate) == expected


@pytest.mark.parametrize(
    "rate", ["3/0s", "0/min", "3/2d", "3", "3/week", "abc/min", "-1/min", "3/s/m", ""]
)
def test_invalid_rates_are_refused(rate):
    with pytest.raises(ValueError):
        parse_rate(rate)


def test_start_up_check_reports_a_bad_configured_rate(settings):
    assert check_rate_limits() == []
    settings.LOGIN_CODE_RATE_LIMITS = {**settings.LOGIN_CODE_RATE_LIMITS, "phone_short": "3/0s"}
    (error,) = check_rate_limits()
    assert error.id == "sokofresh.E001" and "phone_short" in error.msg


@pytest.mark.django_db
def test_hit_refuses_windows_longer_than_the_purge_keeps():
    """RR-7: a window over a day would be purged while still live."""
    from apps.core.ratelimit import hit

    with pytest.raises(ValueError):
        hit("k", 1, 86_401)

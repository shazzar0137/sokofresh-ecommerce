"""Daily SMS budget (KI-012, B-9): atomic, per calendar day in Nairobi time."""

import logging
import threading
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from django.db import connection
from django.utils import timezone

from apps.notifications import sms

NAIROBI = ZoneInfo("Africa/Nairobi")


def _at(monkeypatch, *args):
    moment = datetime(*args, tzinfo=NAIROBI)
    monkeypatch.setattr(timezone, "now", lambda: moment)


@pytest.mark.django_db
def test_budget_stops_sending_at_the_exact_limit(settings, caplog):
    settings.SMS_DAILY_BUDGET = 3
    for _ in range(3):
        sms.send_sms("0712345678", "hello")
    assert sms.budget_remaining() == 0
    with caplog.at_level(logging.WARNING), pytest.raises(sms.SmsBudgetExhausted):
        sms.send_sms("0712345678", "hello")
    with pytest.raises(sms.SmsBudgetExhausted):
        sms.send_sms("0712345678", "hello")
    assert len(sms.outbox) == 3
    # Staff warning logged once, at the first refusal.
    assert caplog.text.count("Daily SMS budget of 3 used up") == 1


@pytest.mark.django_db
def test_failed_sends_still_count(settings):
    settings.SMS_DAILY_BUDGET = 2
    settings.SMS_BACKEND = "apps.notifications.sms.DisabledSmsBackend"
    for _ in range(2):
        with pytest.raises(sms.SmsNotConfigured):
            sms.send_sms("0712345678", "hello")
    assert sms.budget_remaining() == 0


@pytest.mark.django_db
def test_budget_resets_at_midnight_nairobi_time(settings, monkeypatch):
    settings.SMS_DAILY_BUDGET = 1
    _at(monkeypatch, 2026, 12, 5, 23, 59, 59)
    sms.send_sms("0712345678", "hello")
    with pytest.raises(sms.SmsBudgetExhausted):
        sms.send_sms("0712345678", "hello")
    _at(monkeypatch, 2026, 12, 6, 0, 0, 0)
    assert sms.budget_remaining() == 1
    sms.send_sms("0712345678", "hello")


@pytest.mark.django_db
def test_utc_midnight_does_not_reset_the_budget(settings, monkeypatch):
    settings.SMS_DAILY_BUDGET = 1
    _at(monkeypatch, 2026, 12, 6, 2, 59, 0)  # 23:59 UTC on the 5th
    sms.send_sms("0712345678", "hello")
    _at(monkeypatch, 2026, 12, 6, 3, 1, 0)  # 00:01 UTC on the 6th, same Nairobi day
    with pytest.raises(sms.SmsBudgetExhausted):
        sms.send_sms("0712345678", "hello")


@pytest.mark.django_db(transaction=True)
def test_parallel_sends_never_exceed_the_budget(settings):
    settings.SMS_DAILY_BUDGET = 5
    sent, refused = [], []
    barrier = threading.Barrier(12)

    def worker():
        try:
            barrier.wait()
            sms.send_sms("0712345678", "hello")
            sent.append(1)
        except sms.SmsBudgetExhausted:
            refused.append(1)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker) for _ in range(12)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(sent) == 5
    assert len(refused) == 7


@pytest.mark.django_db
def test_staff_are_warned_at_80_percent(settings, caplog):
    settings.SMS_DAILY_BUDGET = 5
    with caplog.at_level(logging.WARNING):
        for _ in range(4):
            sms.send_sms("0712345678", "hello")
    assert caplog.text.count("80% of the daily SMS budget (5) used") == 1


@pytest.mark.django_db
def test_hourly_cache_purge_keeps_todays_budget(settings, monkeypatch):
    """SEC-P5-1: purge_expired_cache must not reset a day-long window."""
    from django.core.management import call_command

    settings.SMS_DAILY_BUDGET = 1
    _at(monkeypatch, 2026, 12, 5, 20, 0, 0)
    sms.send_sms("0712345678", "hello")
    call_command("purge_expired_cache")
    with pytest.raises(sms.SmsBudgetExhausted):
        sms.send_sms("0712345678", "hello")

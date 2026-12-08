"""SMS backends: development, tests, and the production default that refuses to send."""

import pytest
from django.test import override_settings

from apps.notifications import sms

# send_sms spends the daily budget (a PostgreSQL counter).
pytestmark = pytest.mark.django_db


def test_locmem_backend_records_normalised_number():
    sms.send_sms("0712 345 678", "hello")
    assert sms.outbox == [sms.SmsMessage(to="+254712345678", body="hello")]


def test_invalid_number_is_not_sent():
    from apps.core.phone import InvalidPhoneNumber

    with pytest.raises(InvalidPhoneNumber):
        sms.send_sms("+14155550100", "hello")
    assert sms.outbox == []


@override_settings(SMS_BACKEND="apps.notifications.sms.ConsoleSmsBackend")
def test_console_backend_masks_the_number(capsys):
    sms.send_sms("0712345678", "Your code is 123456")
    out = capsys.readouterr().out
    assert "+254712345678" not in out
    assert "+2547*****678" in out


@override_settings(SMS_BACKEND="apps.notifications.sms.DisabledSmsBackend")
def test_disabled_backend_fails_loudly():
    with pytest.raises(sms.SmsNotConfigured):
        sms.send_sms("0712345678", "hello")


def test_ci_file_backend_writes_the_message_to_an_owner_only_file(settings, tmp_path, caplog):
    """Stage A BE-1: the CI job reads the code from this file; nothing is printed."""
    import logging
    import stat

    target = tmp_path / "ci" / "outbox.txt"
    settings.SMS_BACKEND = "apps.notifications.sms.CiFileSmsBackend"
    settings.SMS_CI_OUTBOX_FILE = str(target)
    with caplog.at_level(logging.DEBUG):
        sms.send_sms("0712345678", "Your SokoFresh code is 123456.")
        sms.send_sms("0712345679", "Your SokoFresh code is 654321.")
    lines = target.read_text().splitlines()
    assert lines == [
        "+2547*****678 Your SokoFresh code is 123456.",
        "+2547*****679 Your SokoFresh code is 654321.",
    ]
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    assert "123456" not in caplog.text and "+254712345678" not in caplog.text


@pytest.mark.parametrize("path", ["", "relative/outbox.txt"])
def test_ci_file_backend_needs_an_absolute_path(settings, path):
    settings.SMS_BACKEND = "apps.notifications.sms.CiFileSmsBackend"
    settings.SMS_CI_OUTBOX_FILE = path
    with pytest.raises(sms.SmsNotConfigured):
        sms.send_sms("0712345678", "hello")


def test_ci_file_backend_refuses_a_symlink(settings, tmp_path):
    """Re-review SA-4: a link planted at the path is not followed."""
    folder = tmp_path / "ci"
    folder.mkdir(mode=0o700)
    target = tmp_path / "elsewhere.txt"
    target.write_text("")
    (folder / "outbox.txt").symlink_to(target)
    settings.SMS_BACKEND = "apps.notifications.sms.CiFileSmsBackend"
    settings.SMS_CI_OUTBOX_FILE = str(folder / "outbox.txt")
    with pytest.raises(OSError):
        sms.send_sms("0712345678", "Your SokoFresh code is 123456.")
    assert target.read_text() == ""


@pytest.mark.parametrize("what", ["folder", "file"])
def test_ci_file_backend_refuses_shared_permissions(settings, tmp_path, what):
    folder = tmp_path / "ci"
    folder.mkdir(mode=0o700)
    path = folder / "outbox.txt"
    if what == "folder":
        folder.chmod(0o777)
    else:
        path.write_text("")
        path.chmod(0o644)
    settings.SMS_BACKEND = "apps.notifications.sms.CiFileSmsBackend"
    settings.SMS_CI_OUTBOX_FILE = str(path)
    with pytest.raises(sms.SmsNotConfigured):
        sms.send_sms("0712345678", "Your SokoFresh code is 123456.")

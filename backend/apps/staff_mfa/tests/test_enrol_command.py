"""manage.py enrol_staff_mfa: set up and reset staff two-step sign-in."""

import builtins
import io

import pytest
from django.contrib.sessions.models import Session
from django.core.management import CommandError, call_command
from django_otp.plugins.otp_totp.models import TOTPDevice

from apps.accounts.models import User
from apps.staff_mfa.management.commands.enrol_staff_mfa import Command
from apps.staff_mfa.models import RecoveryCode, RecoveryCodeDevice
from apps.staff_mfa.tests.helpers import STAFF_TEST_PASSWORD, current_code, sign_in

pytestmark = pytest.mark.django_db


class _TTY(io.StringIO):
    def isatty(self):
        return True


@pytest.fixture
def terminal(monkeypatch):
    """Pretend to be an interactive terminal; answers come from ``answers``."""
    answers = []
    out = _TTY()
    monkeypatch.setattr(Command, "terminal_is_interactive", lambda self: True)

    def fake_input(prompt=""):
        value = answers.pop(0)
        return (
            value(TOTPDevice.objects.filter(confirmed=False).last()) if callable(value) else value
        )

    monkeypatch.setattr(builtins, "input", fake_input)
    return answers, out


@pytest.fixture
def staff():
    return User.objects.create_superuser("0712345678", password=STAFF_TEST_PASSWORD)


def _run(*args):
    out = _TTY()
    call_command("enrol_staff_mfa", *args, stdout=out)
    return out.getvalue()


def test_enrols_a_staff_member_and_shows_recovery_codes_once(terminal, staff):
    answers, _ = terminal
    answers.append(current_code)
    text = _run("0712 345 678")
    device = TOTPDevice.objects.get(user=staff)
    assert device.confirmed is True
    assert "set it up" not in text and "Two-step sign-in is set up" in text
    assert RecoveryCode.objects.filter(device__user=staff).count() == 10
    shown = [line.strip() for line in text.splitlines() if line.strip().count("-") == 3]
    assert len(shown) == 10
    stored = "".join(RecoveryCode.objects.values_list("code_hash", flat=True))
    assert all(code.replace("-", "") not in stored for code in shown)


def test_refuses_without_an_interactive_terminal(staff):
    with pytest.raises(CommandError, match="interactive terminal"):
        call_command("enrol_staff_mfa", "0712345678", stdout=io.StringIO())
    assert not TOTPDevice.objects.exists()


@pytest.mark.parametrize("phone", ["0712000999", "not-a-phone"])
def test_refuses_unknown_numbers(terminal, staff, phone):
    with pytest.raises(CommandError):
        _run(phone)


def test_refuses_customers(terminal):
    User.objects.create_user("0712000777")
    with pytest.raises(CommandError, match="No active staff"):
        _run("0712000777")


def test_wrong_codes_leave_nothing_set_up(terminal, staff):
    answers, _ = terminal
    answers.extend(["000000", "111111", "222222"])
    with pytest.raises(CommandError, match="No correct code"):
        _run("0712345678")
    assert not TOTPDevice.objects.exists()
    assert not RecoveryCodeDevice.objects.exists()


def test_already_enrolled_needs_reset(terminal, staff):
    TOTPDevice.objects.create(user=staff, name="app", confirmed=True)
    with pytest.raises(CommandError, match="--reset"):
        _run("0712345678")


def test_reset_replaces_the_setup_and_signs_the_person_out(terminal, staff, client):
    sign_in(client, staff)  # an existing admin session
    old_device = TOTPDevice.objects.get(user=staff)
    other = User.objects.create_user("0712000777")
    client2 = type(client)()
    client2.force_login(other)  # someone else's session survives
    answers, _ = terminal
    answers.append(current_code)
    _run("0712345678", "--reset")
    assert not TOTPDevice.objects.filter(pk=old_device.pk).exists()
    assert TOTPDevice.objects.filter(user=staff, confirmed=True).count() == 1
    sessions = [s.get_decoded().get("_auth_user_id") for s in Session.objects.all()]
    assert str(staff.pk) not in sessions and str(other.pk) in sessions
    assert client.get("/" + __import__("django.conf").conf.settings.ADMIN_URL).status_code == 302

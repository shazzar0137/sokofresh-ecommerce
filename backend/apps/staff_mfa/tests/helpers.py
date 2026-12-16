"""Test helpers: give a staff user an authenticator and sign in through both steps."""

from django.conf import settings
from django_otp.oath import totp
from django_otp.plugins.otp_totp.models import TOTPDevice

STAFF_TEST_PASSWORD = "a-long-staff-password-1"  # noqa: S105 - test value


def enrol(user) -> TOTPDevice:
    """A confirmed authenticator for ``user`` (what enrol_staff_mfa creates)."""
    device = TOTPDevice.objects.filter(user=user, confirmed=True).first()
    return device or TOTPDevice.objects.create(user=user, name="test app", confirmed=True)


def current_code(device: TOTPDevice) -> str:
    """The code the app would show now. Clears the replay marker first so that
    tests signing in twice within 30 seconds are not refused as a replay."""
    TOTPDevice.objects.filter(pk=device.pk).update(last_t=-1)
    device.refresh_from_db()
    value = totp(device.bin_key, device.step, device.t0, device.digits, device.drift)
    return f"{value:0{device.digits}d}"


def admin_url(suffix: str = "") -> str:
    return f"/{settings.ADMIN_URL}{suffix}"


def sign_in(client, user, password: str = STAFF_TEST_PASSWORD, **extra):
    """Password, then code, the way staff really sign in. Returns the client."""
    device = enrol(user)
    response = client.post(
        admin_url("login/"), {"username": user.phone, "password": password}, **extra
    )
    assert response.status_code == 302, response.content[:300]
    assert response["Location"].startswith(admin_url("login/verify/")), response["Location"]
    response = client.post(admin_url("login/verify/"), {"code": current_code(device)}, **extra)
    assert response.status_code == 302, response.content[:300]
    return client

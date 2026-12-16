"""django-otp registers its TOTP device page on the default admin site, which is
SokoFresh's admin. There a signed-in staff member could read another person's
authenticator key or add a device for themselves (review H-1). Enrolment and
reset happen only through ``manage.py enrol_staff_mfa``, so the page is removed.
Recovery-code devices are never registered.
"""

from django.contrib import admin
from django_otp.plugins.otp_totp.models import TOTPDevice

if admin.site.is_registered(TOTPDevice):
    admin.site.unregister(TOTPDevice)

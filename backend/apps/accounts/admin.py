"""Django admin for users (ADR-0008: Django admin is the staff tool)."""

from django import forms
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as DjangoUserAdmin
from django.contrib.auth.forms import AdminUserCreationForm, UserChangeForm

from .models import User


class SokoFreshUserCreationForm(AdminUserCreationForm):
    class Meta:
        model = User
        fields = ("phone",)


class SokoFreshUserChangeForm(UserChangeForm):
    class Meta:
        model = User
        fields = "__all__"
        field_classes: dict[str, type[forms.Field]] = {}


@admin.register(User)
class UserAdmin(DjangoUserAdmin):
    form = SokoFreshUserChangeForm
    add_form = SokoFreshUserCreationForm

    ordering = ("-date_joined",)
    list_display = (
        "__str__",
        "masked_phone",
        "phone_verified",
        "is_staff",
        "is_active",
        "date_joined",
    )
    list_filter = ("is_staff", "is_superuser", "is_active", "phone_verified", "groups")
    search_fields = ("phone", "full_name", "email")
    readonly_fields = ("date_joined", "last_login")

    fieldsets = (
        (None, {"fields": ("phone", "phone_verified", "password")}),
        ("Personal details", {"fields": ("full_name", "email")}),
        (
            "Roles and permissions",
            {"fields": ("is_active", "is_staff", "is_superuser", "groups", "user_permissions")},
        ),
        ("Dates", {"fields": ("last_login", "date_joined")}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": ("phone", "usable_password", "password1", "password2"),
            },
        ),
    )

    def get_readonly_fields(self, request, obj=None):
        fields = super().get_readonly_fields(request, obj)
        if obj is not None and obj.phone is None:
            # A deleted account (D-055): its number was cleared on purpose and
            # must not be typed back in; reactivation is not possible here.
            return (*fields, "phone", "phone_verified", "is_active")
        return fields

    @admin.display(description="Phone")
    def masked_phone(self, obj: User) -> str:
        from apps.core.phone import mask_phone

        return mask_phone(obj.phone) if obj.phone else "(cleared)"


# Staff second-step devices are managed only with `manage.py staff_mfa` (logged,
# names the responsible superuser, ends sessions). django-otp's own admin page
# would let a hijacked superuser session redirect someone's codes (SEC-003).
def _unregister_otp_admin() -> None:
    from django_otp.plugins.otp_email.models import EmailDevice

    if admin.site.is_registered(EmailDevice):
        admin.site.unregister(EmailDevice)


_unregister_otp_admin()

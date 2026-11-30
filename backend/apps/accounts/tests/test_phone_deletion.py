"""D-055: a deleted account's phone number is cleared and a keyed hash kept."""

import pytest
from django.db import IntegrityError, connection, transaction
from django.test import override_settings

from apps.accounts.admin import UserAdmin
from apps.accounts.models import User
from apps.accounts.services import clear_phone_for_deletion, hash_phone
from apps.core.phone import InvalidPhoneNumber

from .factories import UserFactory

pytestmark = pytest.mark.django_db


def _raw_update(sql: str, params: list) -> None:
    with transaction.atomic(), connection.cursor() as cursor:
        cursor.execute(sql, params)


def test_hash_is_64_hex_characters_and_ignores_input_format():
    assert hash_phone("0712 345 678") == hash_phone("+254712345678")
    digest = hash_phone("+254712345678")
    assert len(digest) == 64 and set(digest) <= set("0123456789abcdef")


def test_hash_is_keyed_not_a_plain_sha256():
    import hashlib

    assert hash_phone("+254712345678") != hashlib.sha256(b"+254712345678").hexdigest()
    with override_settings(PHONE_HASH_KEY="another-key-0123456789"):
        other = hash_phone("+254712345678")
    assert other != hash_phone("+254712345678")


def test_hash_refuses_an_invalid_number():
    with pytest.raises(InvalidPhoneNumber):
        hash_phone("12345")


def test_clearing_frees_the_number_keeps_hash_and_deactivates():
    user = UserFactory(phone="+254712345678")
    cleared = clear_phone_for_deletion(user)
    cleared.refresh_from_db()
    assert cleared.phone is None
    assert cleared.phone_hash == hash_phone("+254712345678")
    assert cleared.is_active is False and cleared.phone_verified is False
    assert str(cleared) == "Deleted account"
    # The recycled number can be used by its next owner.
    newcomer = User.objects.create_user("0712345678")
    assert newcomer.phone == "+254712345678"


def test_clearing_is_idempotent():
    user = UserFactory()
    first = clear_phone_for_deletion(user)
    second = clear_phone_for_deletion(first)
    assert second.phone_hash == first.phone_hash and second.phone is None


def test_many_cleared_accounts_can_share_null_and_even_the_same_hash():
    # The same number deleted twice (two owners over time) is allowed.
    a = clear_phone_for_deletion(UserFactory(phone="+254712345678"))
    b = clear_phone_for_deletion(UserFactory(phone="+254712345678"))
    assert a.phone_hash == b.phone_hash
    assert User.objects.filter(phone__isnull=True).count() == 2


def test_database_still_rejects_non_kenyan_numbers_when_present():
    user = UserFactory()
    with pytest.raises(IntegrityError):
        _raw_update("UPDATE accounts_user SET phone = %s WHERE id = %s", ["0712345678", user.pk])


def test_database_rejects_a_user_with_neither_phone_nor_hash():
    user = UserFactory(is_active=False)
    with pytest.raises(IntegrityError):
        _raw_update("UPDATE accounts_user SET phone = NULL WHERE id = %s", [user.pk])


def test_database_rejects_phone_and_hash_together():
    user = UserFactory()
    with pytest.raises(IntegrityError):
        _raw_update("UPDATE accounts_user SET phone_hash = %s WHERE id = %s", ["a" * 64, user.pk])


@pytest.mark.parametrize("bad_hash", ["A" * 64, "a" * 63, "g" * 64, ""])
def test_database_rejects_malformed_hash(bad_hash):
    user = UserFactory(is_active=False)
    with pytest.raises(IntegrityError):
        _raw_update(
            "UPDATE accounts_user SET phone = NULL, phone_hash = %s WHERE id = %s",
            [bad_hash, user.pk],
        )


def test_database_rejects_an_active_account_without_a_number():
    user = clear_phone_for_deletion(UserFactory())
    with pytest.raises(IntegrityError):
        _raw_update("UPDATE accounts_user SET is_active = TRUE WHERE id = %s", [user.pk])


def test_cleared_account_cannot_be_found_by_phone_for_sign_in():
    from apps.accounts.adapter import AccountAdapter

    user = UserFactory(phone="+254712345678")
    clear_phone_for_deletion(user)
    assert AccountAdapter().get_user_by_phone("0712345678") is None


def test_admin_makes_phone_and_activation_read_only_for_cleared_accounts(rf):
    from django.contrib import admin as django_admin

    model_admin = UserAdmin(User, django_admin.site)
    cleared = clear_phone_for_deletion(UserFactory())
    live = UserFactory()
    request = rf.get("/")
    assert {"phone", "is_active"} <= set(model_admin.get_readonly_fields(request, cleared))
    assert "phone" not in model_admin.get_readonly_fields(request, live)
    assert model_admin.masked_phone(cleared) == "(cleared)"

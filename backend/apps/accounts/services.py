"""Account operations used by other apps and by staff tools.

D-055: when an account is deleted, its phone number is cleared so the number
can be used by its next owner, and a keyed one-way hash of the old number is
kept. The full deletion flow (FR-43) arrives later; this is the phone step.
"""

from django.conf import settings
from django.db import transaction
from django.utils.crypto import salted_hmac

from apps.core.phone import normalize_kenyan_mobile

from .models import User

_HASH_SALT = "sokofresh.accounts.phone_hash"


def hash_phone(phone: str) -> str:
    """Keyed SHA-256 of the normalised number, as 64 lower-case hex characters.

    A plain hash would be easy to reverse (there are only about 200 million
    Kenyan mobile numbers), so the hash is keyed with PHONE_HASH_KEY. Changing
    that key means old hashes no longer match new ones.
    """
    normalized = normalize_kenyan_mobile(phone)
    return salted_hmac(
        _HASH_SALT, normalized, secret=settings.PHONE_HASH_KEY, algorithm="sha256"
    ).hexdigest()


def clear_phone_for_deletion(user: User) -> User:
    """Replace the user's number with its hash and deactivate the account.

    Idempotent: an account whose number was already cleared is left unchanged.
    """
    with transaction.atomic():
        locked = User.objects.select_for_update().get(pk=user.pk)
        if locked.phone is None:
            return locked
        locked.phone_hash = hash_phone(locked.phone)
        locked.phone = None
        locked.phone_verified = False
        locked.is_active = False
        locked.save(update_fields=["phone", "phone_hash", "phone_verified", "is_active"])
    return locked

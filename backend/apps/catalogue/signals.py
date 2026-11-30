"""Remove an image file from storage when its row is deleted (review SEC-11).

Django leaves files behind by default, so a photo deleted by mistake would stay
public at its URL. Deletion runs after the transaction commits, so a rolled-back
delete never loses the file.
"""

from django.db import transaction


def delete_file_after_commit(sender, instance, **kwargs) -> None:
    for field_name in ("image",):
        field_file = getattr(instance, field_name, None)
        if field_file and field_file.name:
            storage, name = field_file.storage, field_file.name
            transaction.on_commit(lambda storage=storage, name=name: storage.delete(name))


def delete_replaced_meal_kit_image(sender, instance, **kwargs) -> None:
    """When a kit's image is replaced or cleared, remove the old file."""
    if not instance.pk:
        return
    old = sender.objects.filter(pk=instance.pk).values_list("image", flat=True).first()
    if old and old != instance.image.name:
        storage = instance.image.storage
        transaction.on_commit(lambda: storage.delete(old))

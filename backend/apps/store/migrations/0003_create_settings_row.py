"""Create the single store-settings row, so public reads never write (review SEC-8)."""

from django.db import migrations


def create_row(apps, schema_editor):
    StoreSettings = apps.get_model("store", "StoreSettings")
    StoreSettings.objects.get_or_create(singleton=True)


class Migration(migrations.Migration):
    dependencies = [("store", "0002_threshold_cap_and_announcement_check")]

    operations = [migrations.RunPython(create_row, migrations.RunPython.noop)]

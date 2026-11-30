"""Migration 0004 (D-055) keeps existing users and can be reversed when safe."""

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

BEFORE = [("accounts", "0003_user_email_password_constraints")]
AFTER = [("accounts", "0004_user_phone_nullable_and_hash")]


def _migrate(targets):
    executor = MigrationExecutor(connection)
    executor.loader.build_graph()
    executor.migrate(targets)
    return executor.loader.project_state(targets).apps


@pytest.mark.django_db(transaction=True)
def test_forward_migration_keeps_existing_users_and_reverse_works():
    try:
        old_apps = _migrate(BEFORE)
        OldUser = old_apps.get_model("accounts", "User")
        OldUser.objects.create(phone="+254712345678", password="!unusable")

        new_apps = _migrate(AFTER)
        NewUser = new_apps.get_model("accounts", "User")
        user = NewUser.objects.get(phone="+254712345678")
        assert user.phone_hash is None and user.is_active

        # Reverse is safe while no number has been cleared.
        old_apps = _migrate(BEFORE)
        assert old_apps.get_model("accounts", "User").objects.filter(phone="+254712345678").exists()
    finally:
        _migrate(MigrationExecutor(connection).loader.graph.leaf_nodes())

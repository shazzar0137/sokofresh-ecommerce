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


@pytest.mark.django_db(transaction=True)
def test_reverse_is_refused_clearly_once_an_account_was_deleted():
    """Review DB-5: no half-done reverse that fails on NOT NULL."""
    from django.db.migrations.exceptions import IrreversibleError

    from apps.accounts.models import User
    from apps.accounts.services import clear_phone_for_deletion

    clear_phone_for_deletion(User.objects.create_user("0712000001"))
    try:
        with pytest.raises(IrreversibleError, match="D-055"):
            _migrate(BEFORE)
    finally:
        _migrate(MigrationExecutor(connection).loader.graph.leaf_nodes())


@pytest.mark.django_db(transaction=True)
def test_stock_history_trigger_is_removed_on_reverse_and_restored():
    def trigger_exists() -> bool:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT 1 FROM pg_trigger WHERE tgname = 'inventory_stockmovement_append_only'"
            )
            return cursor.fetchone() is not None

    try:
        assert trigger_exists()
        _migrate([("inventory", "0001_initial")])
        assert not trigger_exists()
        _migrate([("inventory", "0003_threshold_cap_and_history_index")])
        assert trigger_exists()
    finally:
        _migrate(MigrationExecutor(connection).loader.graph.leaf_nodes())


def test_pg_trgm_extension_is_installed(db):
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'")
        assert cursor.fetchone() is not None

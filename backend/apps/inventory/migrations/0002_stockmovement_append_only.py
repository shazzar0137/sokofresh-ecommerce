"""Stock history is append-only, enforced by PostgreSQL.

A trigger refuses UPDATE and DELETE on inventory_stockmovement, so even a bug
or a raw SQL query cannot rewrite why stock changed (backend analysis §2.2).
TRUNCATE (used only by the test suite to reset tables) is not affected.
"""

from django.db import migrations

CREATE = """
CREATE FUNCTION inventory_stockmovement_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'inventory_stockmovement is append-only (% refused)', TG_OP
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER inventory_stockmovement_append_only
BEFORE UPDATE OR DELETE ON inventory_stockmovement
FOR EACH ROW EXECUTE FUNCTION inventory_stockmovement_append_only();
"""

DROP = """
DROP TRIGGER IF EXISTS inventory_stockmovement_append_only ON inventory_stockmovement;
DROP FUNCTION IF EXISTS inventory_stockmovement_append_only();
"""


class Migration(migrations.Migration):
    dependencies = [("inventory", "0001_initial")]

    operations = [migrations.RunSQL(CREATE, reverse_sql=DROP)]

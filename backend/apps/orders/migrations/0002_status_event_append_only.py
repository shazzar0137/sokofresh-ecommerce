"""Order status history is append-only, enforced by PostgreSQL (A-5).

Same pattern as inventory 0002: a trigger refuses UPDATE and DELETE on
orders_orderstatusevent, so neither a bug nor raw SQL can rewrite who changed
an order and why. TRUNCATE (used only by the test suite) is not affected.
"""

from django.db import migrations

CREATE = """
CREATE FUNCTION orders_orderstatusevent_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'orders_orderstatusevent is append-only (% refused)', TG_OP
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER orders_orderstatusevent_append_only
BEFORE UPDATE OR DELETE ON orders_orderstatusevent
FOR EACH ROW EXECUTE FUNCTION orders_orderstatusevent_append_only();
"""

DROP = """
DROP TRIGGER IF EXISTS orders_orderstatusevent_append_only ON orders_orderstatusevent;
DROP FUNCTION IF EXISTS orders_orderstatusevent_append_only();
"""


class Migration(migrations.Migration):
    dependencies = [("orders", "0001_initial")]

    operations = [migrations.RunSQL(CREATE, reverse_sql=DROP)]

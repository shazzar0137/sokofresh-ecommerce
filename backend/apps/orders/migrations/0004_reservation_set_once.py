"""A reservation's release and consumption are set once and never cleared (A-2).

A trigger refuses an UPDATE that changes order, product or quantity, or that
changes ``released_at`` / ``consumed_at`` once set. Clearing ``released_at``
would let the same units be released (and stock added back) a second time.
Setting a NULL value once is allowed; deletes are already refused by PROTECT
from stock movements and orders.
"""

from django.db import migrations

CREATE = """
CREATE FUNCTION orders_orderreservation_set_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.product_id IS DISTINCT FROM OLD.product_id
       OR NEW.quantity IS DISTINCT FROM OLD.quantity
       OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at)
       OR (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
    THEN
        RAISE EXCEPTION 'orders_orderreservation: set-once fields cannot change'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER orders_orderreservation_set_once
BEFORE UPDATE ON orders_orderreservation
FOR EACH ROW EXECUTE FUNCTION orders_orderreservation_set_once();
"""

DROP = """
DROP TRIGGER IF EXISTS orders_orderreservation_set_once ON orders_orderreservation;
DROP FUNCTION IF EXISTS orders_orderreservation_set_once();
"""


class Migration(migrations.Migration):
    dependencies = [("orders", "0003_m3_review_checks")]

    operations = [migrations.RunSQL(CREATE, reverse_sql=DROP)]

"""The 50-line trigger locks the basket row before counting (adversarial ADV-9).

Without the lock, two transactions that skip the service could each count 49
lines and both insert. ``FOR UPDATE`` on the basket row serialises them, the
same lock the service already takes.
"""

from django.db import migrations

LOCKING = """
CREATE OR REPLACE FUNCTION basket_line_limit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM basket_basket WHERE id = NEW.basket_id FOR UPDATE;
    IF (SELECT count(*) FROM basket_basketline
        WHERE basket_id = NEW.basket_id AND id <> NEW.id) >= 50 THEN
        RAISE EXCEPTION 'basket % already has 50 lines', NEW.basket_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
"""

PREVIOUS = """
CREATE OR REPLACE FUNCTION basket_line_limit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT count(*) FROM basket_basketline
        WHERE basket_id = NEW.basket_id AND id <> NEW.id) >= 50 THEN
        RAISE EXCEPTION 'basket % already has 50 lines', NEW.basket_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
"""


class Migration(migrations.Migration):
    dependencies = [("basket", "0002_line_limit_trigger")]

    operations = [migrations.RunSQL(LOCKING, reverse_sql=PREVIOUS)]

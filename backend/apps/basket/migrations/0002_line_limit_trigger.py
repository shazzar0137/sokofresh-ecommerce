"""At most 50 lines per basket, enforced by PostgreSQL as well as the service.

The service checks the limit while holding the basket row lock; this trigger is
the backstop for any other code path. Moving a line to another basket (merge at
sign-in) counts against the target basket.
"""

from django.db import migrations

CREATE = """
CREATE FUNCTION basket_line_limit() RETURNS trigger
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

CREATE TRIGGER basket_line_limit
BEFORE INSERT OR UPDATE OF basket_id ON basket_basketline
FOR EACH ROW EXECUTE FUNCTION basket_line_limit();
"""

DROP = """
DROP TRIGGER IF EXISTS basket_line_limit ON basket_basketline;
DROP FUNCTION IF EXISTS basket_line_limit();
"""


class Migration(migrations.Migration):
    dependencies = [("basket", "0001_initial")]

    operations = [migrations.RunSQL(CREATE, reverse_sql=DROP)]

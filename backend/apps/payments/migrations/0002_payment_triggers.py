"""Payment rules enforced by PostgreSQL (Phase 7 B1; plan §5, §6 "History").

- ``payments_paymentevent`` is append-only (same pattern as stock and order
  history): a trigger refuses UPDATE and DELETE.
- A payment is never deleted.
- A payment's code, who sent it, how and when are fixed. Its expected amount
  is always the total of the order it belongs to: on insert, and when the
  superuser moves the code to another order (the only time ``order`` and the
  amount change, and they change together).

TRUNCATE (used only by the test suite to reset tables) is not affected.
"""

from django.db import migrations

CREATE = """
CREATE FUNCTION payments_paymentevent_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'payments_paymentevent is append-only (% refused)', TG_OP
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER payments_paymentevent_append_only
BEFORE UPDATE OR DELETE ON payments_paymentevent
FOR EACH ROW EXECUTE FUNCTION payments_paymentevent_append_only();

CREATE FUNCTION payments_payment_no_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'payments_payment rows are never deleted'
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER payments_payment_no_delete
BEFORE DELETE ON payments_payment
FOR EACH ROW EXECUTE FUNCTION payments_payment_no_delete();

CREATE FUNCTION payments_payment_fixed_fields() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    order_total integer;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.mpesa_code IS DISTINCT FROM OLD.mpesa_code
           OR NEW.submitted_by_id IS DISTINCT FROM OLD.submitted_by_id
           OR NEW.source IS DISTINCT FROM OLD.source
           OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
           OR NEW.public_id IS DISTINCT FROM OLD.public_id THEN
            RAISE EXCEPTION 'a payment''s code, sender and time are fixed'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.order_id = OLD.order_id
           AND NEW.amount_expected_kes IS DISTINCT FROM OLD.amount_expected_kes THEN
            RAISE EXCEPTION 'a payment''s expected amount is fixed'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF NEW.order_id = OLD.order_id THEN
            RETURN NEW;
        END IF;
    END IF;
    SELECT total_kes INTO order_total FROM orders_order WHERE id = NEW.order_id;
    IF NEW.amount_expected_kes IS DISTINCT FROM order_total THEN
        RAISE EXCEPTION 'a payment''s expected amount must be its order''s total'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER payments_payment_fixed_fields
BEFORE INSERT OR UPDATE ON payments_payment
FOR EACH ROW EXECUTE FUNCTION payments_payment_fixed_fields();
"""

DROP = """
DROP TRIGGER IF EXISTS payments_payment_fixed_fields ON payments_payment;
DROP FUNCTION IF EXISTS payments_payment_fixed_fields();
DROP TRIGGER IF EXISTS payments_payment_no_delete ON payments_payment;
DROP FUNCTION IF EXISTS payments_payment_no_delete();
DROP TRIGGER IF EXISTS payments_paymentevent_append_only ON payments_paymentevent;
DROP FUNCTION IF EXISTS payments_paymentevent_append_only();
"""


class Migration(migrations.Migration):
    dependencies = [("payments", "0001_payment_records")]

    operations = [migrations.RunSQL(CREATE, reverse_sql=DROP)]

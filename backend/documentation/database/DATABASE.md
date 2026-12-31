# Database (as implemented)

_Updated 2026-11-30 (Phase 4 catalogue slice, after its independent review). The full planned data model is in `../architecture/BACKEND_ANALYSIS_2026-11.md` §2–3 (with amendments); tables are added phase by phase._

## Engine and connection

- **PostgreSQL** via the Django ORM (ADR-0003). Tests run against real PostgreSQL, never SQLite.
- Connection from the `DATABASE_URL` environment variable (django-environ), e.g. `postgres://user:password@host:5432/db?sslmode=require`. Never written in code.
- Connections reused for 60 s (`DATABASE_CONN_MAX_AGE`) with health checks; **0 in development** (runserver opens a thread per request and kept connections pile up: reviews SEC-3/PERF-12). Production server and pool size: decide with KI-014 (Phase 8).
- Extension **`pg_trgm`** (product search), created by migration `catalogue.0001`. It is a "trusted" extension (PostgreSQL 13+), so the database owner creates it without superuser rights; Neon supports it.
- **Neon pooler:** if `DATABASE_URL` uses Neon's pooled (`-pooler`) host, set `DATABASE_TRANSACTION_POOLER=true` (turns off server-side cursors, which PgBouncer transaction mode cannot handle). With the direct host, leave it unset.
- Timestamps stored in **UTC**; displayed and cut-offs calculated in **Africa/Nairobi** (`USE_TZ = True`, `TIME_ZONE = "Africa/Nairobi"`).

| Environment | Database | Status |
|---|---|---|
| Local development | Local PostgreSQL 16+ or a Neon development branch | Local PostgreSQL 16 used while building Phase 3 |
| Automated tests | Temporary `test_<name>` database created by pytest-django | Working |
| CI | PostgreSQL 17 service container in GitHub Actions | Configured, not yet run on GitHub |
| Neon development | Neon Free project | **Not set up yet** (needs the owner's Neon account) |
| Staging / production | Neon paid plan or host Postgres (Phase 8) | Not set up |

## Tables in Phase 3

| Table | From | Purpose |
|---|---|---|
| `accounts_user` | `apps.accounts` | Custom user (below) |
| `accounts_user_groups`, `accounts_user_user_permissions` | Django auth | Role membership and per-user permissions |
| `auth_group` (+ permissions) | Django auth | Roles: **Customer, Rider, Staff, Admin** (created by migration `accounts.0002`) |
| `django_session` | Django sessions | Signed-in sessions; allauth's pending login-code state |
| `django_admin_log` | Django admin | Admin action history |
| `django_tasks_database_dbtaskresult` | django-tasks-db | Background task queue (ADR-0010) |
| `sokofresh_cache` | Django database cache | Rate-limit counters. Created by migration `core.0001`; limit 100,000 rows (about 40 MB). Expired rows are removed by `manage.py purge_expired_cache`, which must run from host cron (e.g. hourly; ADR-0011 item 9). Residual risk: a flood from many IP addresses can still evict counters until Turnstile is added in Phase 5 (KI-012) |
| `django_content_type`, `auth_permission`, `django_migrations` | Django | Framework bookkeeping |

## Tables added in Phase 4

| Table | Purpose | Main database rules |
|---|---|---|
| `catalogue_category` | Category tabs (data, not code) | unique slug (format CHECK); English and Swahili names not blank |
| `catalogue_source` | Farm or supplier profile; contact columns are **staff only** | kind in (farm, supplier) |
| `catalogue_product` | Products | integer KES `price_kes` > 0; `compare_at_price_kes` NULL or > price; names/unit not blank; `tile_tone` one of 15 design colours or empty; category PROTECT; `is_demo` marks seed data |
| `catalogue_productimage` | Photos, ordered | alt text not blank; files re-encoded on upload and deleted with the row |
| `catalogue_mealkit`, `catalogue_mealkititem` | Kits and their items | price > 0; an image needs alt text; item quantity > 0; one row per product per kit; product PROTECT |
| `inventory_stocklevel` | Sellable stock now, one row per product (created with the product) | quantity ≥ 0; low-stock threshold NULL or ≤ 50. A plain `save()` never writes the quantity |
| `inventory_stockmovement` | Append-only stock history (who, when, change, result, reason, note) | change ≠ 0; result ≥ 0; reason in list; **trigger refuses UPDATE and DELETE** (migration `inventory.0002`); product and actor PROTECT |
| `store_storesettings` | One row (created by migration `store.0003`) | singleton CHECK + unique; at least one payment timing (B-5); fast radius 1–200 km (default 42, B-14); dispatch point both-or-neither and in range; free-delivery threshold NULL or > 0; low-stock default ≤ 50; an active announcement needs text |
| `delivery_deliveryzone` | Zones for the zone picker | county in (nairobi, kiambu, kajiado, machakos) (B-8); mode in (fast, slots); ETA both-or-neither, min > 0, max ≥ min, only for fast zones |
| `core_ratelimitcounter` | Fixed-window request counters for the public catalogue limit | unique (key, window); one atomic `INSERT … ON CONFLICT` per request; old rows removed by `purge_expired_cache` |
| `auditlog_logentry` | django-auditlog: staff edits to catalogue, prices, stock thresholds, settings and zones, with the staff user; no IP address | Users and stock movements are deliberately not audited (D-055, B-10) |

**How stock changes:** only through `apps/inventory/services.py`, which locks the `StockLevel` row (`SELECT … FOR UPDATE`), checks the result is not negative, saves it and writes a `StockMovement`, in one transaction (backend analysis §3.4). Tested with parallel threads. Known limits (code rules, not database rules): a queryset `.update()` on `quantity_available` or `bulk_update` would change stock without a movement (DB-7); and the role that owns the tables can disable the history trigger or `TRUNCATE` (DB-2: a separate runtime database role is planned for Phase 8, KI-025).

**Search indexes:** GIN trigram indexes on `name_en`/`name_sw` (word-similarity operator) and on `UPPER(name_en)`/`UPPER(name_sw)` (case-insensitive substring); the search combines them with `UNION` because PostgreSQL misjudges an `OR` of them (measured 7 ms vs 224 ms at 30,000 products, re-review: 0.5–58 ms with realistic names). After a bulk import run `VACUUM ANALYZE catalogue_product`: until the GIN indexes' pending list is flushed, PostgreSQL may scan the table instead (re-review RR-6).

## Tables added in Phase 6 (WS-3)

- `delivery_address` (customer's saved pins, at most 20), `delivery_deliveryslot`
  (zone, start, end, cut-off, capacity).
- `orders_order` (snapshot of address, slot and totals; `reference` unique,
  `(customer, idempotency_key)` unique), `orders_orderline` (snapshots),
  `orders_orderreservation` (units held per product; released or consumed once,
  set-once trigger), `orders_orderstatusevent` (append-only history, trigger).
- `inventory_stockmovement` gains `reservation` and the reasons `order_reserved`,
  `order_cancelled`, `order_expired`, with sign CHECKs and at most one reserve and
  one release movement per reservation.
- Reversing `inventory 0004/0005` fails once order stock movements exist (the old
  reason CHECK comes back); that is expected.

## Tables added in Phase 7 (B1 payments)

- `orders_order.status` and `orders_orderstatusevent.from_status/to_status`
  widened from 20 to 25 characters for `awaiting_verification` (21; a varchar
  widening rewrites nothing). CHECK: only pay-now orders wait for verification.
- `payments_payment`: one M-Pesa code. `mpesa_code` unique for good (rejected
  codes included) and stored cleaned (CHECK `^[A-Z0-9]{10}$`); `amount_expected_kes`
  equals the order total (trigger, on insert and on a move); `paid` only with
  `amount_received_kes` equal to it (CHECK); at most one `paid`, one
  `awaiting_verification` and one `late` per order (partial unique indexes);
  `used_attempt` marks a code rejected while the order waited for it (one of
  the 3 tries; a reopen on an open order or a move gives it back, payments 0004);
  `decided_at` set exactly when not waiting (CHECK); never deleted, and its code,
  sender, source, time and key never change (triggers); `(submitted_by,
  idempotency_key)` unique when a key is set. `payer_phone` lives only here so
  account deletion can clear it (plan §8).
- `payments_paymentevent`: append-only history of every decision (trigger); no
  phone column.
- `payments_paymentrefusal`: codes the API refused (409), unique per
  `(customer, order, mpesa_code)`, with a count and a "checked" mark.
- `store_storesettings` gains `pochi_number` (CHECK `^0[17][0-9]{8}$` or empty),
  `pochi_name` (required with a number) and `pochi_changed_at`.

## Locks and lock order (authoritative, Phase 6; payments added in Phase 7 B1)

Every path takes row locks in this one order, so two transactions can wait for
each other but never deadlock:

**basket row → address row → order row → payment rows → stock rows (ascending product id) → slot row**

| Path | Locks, in order | Notes |
|---|---|---|
| Place an order (`orders/placement.py`) | lazy expiry first, **outside** the transaction (one short transaction per overdue order, `skip_locked`); then basket row (FOR UPDATE) → address row (FOR NO KEY UPDATE, own row only) → stock rows in one ordered statement → slot row. The open-order count (`max_open_orders`, D-098) is a plain read under the basket lock, so two placements by one customer are serialised | The new order row is inserted **after** the slot lock: its foreign key takes KEY SHARE on the slot, and inserting first would let two placements for one slot deadlock |
| Status change, release, consume (`orders/services.py transition`) | order row → stock rows by product id (release: one by one, ascending; deliver: all up front) | Expiry takes the order with `skip_locked`, then the same path |
| Shelf count / stock adjust (`inventory/services.py`) | one stock row | `held_quantity` is a plain read under that lock |
| Basket writes (`basket/services.py`) | guest: session row → basket row; signed in: basket row; merge at sign-in: guest basket → customer basket | Reads stock, never locks it. Add/change first run lazy expiry (D-098) outside any transaction, like placement |
| Lazy expiry on reads (`orders/lazy_expiry.py`): quote, product and meal-kit reads | none until something is overdue; then the expiry path above (`skip_locked`, one short transaction per order) | Catalogue reads check at most once per 30 s per process; never inside another transaction |
| Address create / update / delete (`delivery/services.py`) | create: user row (FOR NO KEY UPDATE) → insert; update: address row; delete: address row (then Django sets orders' link to NULL) | Google is called **before** any lock |
| Slot admin edits | slot row | — |
| Send an M-Pesa code (`payments/services.py submit_code`, `record_delivery_code`) | order row → (an overdue hold is expired through `transition`: order → stock) → insert the payment → `transition` to `awaiting_verification` (order row again, re-entrant) | The code's uniqueness is the unique index; a code taken meanwhile is caught in a savepoint and answered 409. A refused code is listed for staff in its **own** short transaction after the main one |
| Staff decisions (`verify`, `found_wrong_amount`, `reject`, `reopen`, `close_refund`) | order row → payment row → (`transition`: order, then stock rows on cancel) | `_lock` reads the payment's order id without a lock, locks the order, then the payment; if a move changed it meanwhile it **refuses** ("try again") and the transaction rolls back, rather than lock a second order while holding the payment (B1 race review L2). Each path reads the clock **once**, after the order lock, and passes it to `transition(now=...)` (race review M1) |
| Move a code (`move`, superuser) | both order rows in ascending id order → payment row → `transition` on either order | Never holds a stock lock while waiting for an order lock |
| Cancel (`transition` → `payments.order_cancelled`) | order row → payment rows (ascending id) → stock rows | A paid code becomes refund due; one being checked stays on the list |

No path waits for an order lock while holding a stock, slot or address lock.
Inserts take KEY SHARE on the rows they reference (user, zone, product, kit,
slot, address); the only conflicting lockers hold no stock locks, so they wait
but never form a cycle. Changing any path means updating this table.

## The custom user model (`accounts_user`)

Created before the first migration (Django cannot easily switch user models later).

| Column | Type | Rules |
|---|---|---|
| `id` | bigint identity | Primary key; never shown in URLs |
| `phone` | varchar(16), nullable | **Unique when present**; login identifier; **CHECK** `^\+254[17][0-9]{8}$` when present. NULL only for a deleted account (D-055) |
| `phone_hash` | varchar(64), nullable | Keyed HMAC-SHA256 of a deleted account's number (`DJANGO_PHONE_HASH_KEY`, required in production). **CHECKs:** exactly one of phone / phone_hash; 64 lower-case hex; no phone ⇒ inactive and not verified. Partial index for exact lookups |
| `phone_verified` | boolean | Set when the user confirms a code |
| `email` | varchar(254), nullable | Optional; **unique ignoring case** when present (`accounts_user_email_unique_ci`); **CHECK** NULL or non-empty, trimmed and lower-case (`accounts_user_email_normalised`); normalised on every save |
| `full_name` | varchar(150) | Optional |
| `password` | varchar(128) | Hashed. Customers have an *unusable* password (they sign in with codes); staff have a real one. **CHECK** not empty (`accounts_user_password_set`) |
| `is_staff`, `is_superuser`, `is_active` | boolean | Django admin access and status |
| `date_joined`, `last_login` | timestamptz | — |

The phone CHECK and email uniqueness are **database constraints**, so even code that bypasses the model cannot store an invalid number or a duplicate email (tested in `apps/accounts/tests/test_user_model.py`).

## Migrations

- Generated per app with `uv run python manage.py makemigrations`, committed, and never edited after being applied in a shared environment.
- CI and the test suite fail if a model change has no migration.
- Current migrations: `core.0001_create_cache_table`, `core.0002_ratelimitcounter`; `accounts.0001`–`0005` (0004–0005: D-055, with a reverse guard that refuses clearly once any account was deleted); `catalogue.0001`–`0002`; `inventory.0001`–`0003` (0002: append-only trigger); `store.0001`–`0003` (0003: creates the settings row); `delivery.0001`–`0002`.
- Role permissions for the Phase 4 models are added after every `migrate` (`apps/store/permissions.py`, post_migrate); it only adds, so removing a permission later needs a data migration.
- Admin login accepts local phone formats (`UserManager.get_by_natural_key` normalises).

## Deploying to a new database

```
uv run python manage.py migrate
```
(`migrate` also creates the cache table.) Then schedule, e.g. hourly:
```
uv run python manage.py purge_expired_cache
```

## Design decision: deleted customers' phone numbers (D-055)

**DB-4 (decided 2026-11-27, D-055; implemented 2026-11-30, Phase 4):** the approved deletion plan (backend analysis §3.5) replaces a deleted customer's phone with a one-way hash, but the phone column only accepts real Kenyan numbers (CHECK constraint, 16 characters), and keeping a hashed or old number would also block the number's next owner (Kenyan operators recycle numbers). Decision: make `phone` nullable (unique when present, the Kenyan-number check only when present) and keep the hash in a separate column. Implemented as the first Phase 4 backend task (KI-011): `accounts.services.clear_phone_for_deletion()` locks the row, stores the hash, clears the number and deactivates the account (idempotent). The full deletion flow (FR-43) comes later.

## Not yet done

- Neon project and development branch (owner account needed). `pg_trgm` is on Neon's supported-extension list (checked 2026-11-30); not yet tried on a real Neon branch.
- Separate migration-owner and runtime database roles (runtime role: only SELECT/INSERT on history tables) — Phase 8, KI-025.
- Backups and restore tests (Phase 8).

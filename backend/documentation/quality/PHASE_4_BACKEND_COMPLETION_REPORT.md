# Phase 4 backend: catalogue slice — completion report

_2026-11-30. Branch `feature/phase-4-catalogue-slice` (from `main` `c0a2047`). Not merged: the owner merges by pull request._

**Status: the backend quality gate is passed for development.** There are no open Critical or High findings, and every result below was measured on the final commit. The phase is **not approved for deployment**: the deployment blockers listed in §10 are still open.

## 1. What was built

| Part | Modules | Summary |
|---|---|---|
| Prerequisite D-055 | `apps/accounts` (migrations 0004–0005, `services.py`) | Deleted accounts lose their phone number and keep a keyed hash instead (details in §2) |
| Catalogue | `apps/catalogue` | Categories, farms/suppliers, products, product images and meal kits (details in §2) |
| Inventory | `apps/inventory` | Sellable stock per product, append-only stock history, locked set/adjust services |
| Store settings | `apps/store` | Store details, homepage messages, delivery and payment settings (details in §2) |
| Delivery zones | `apps/delivery` | The list of delivery zones, read-only for the public (details in §2) |
| Shared | `apps/core` | Shared building blocks for the public API (details in §2) |
| Admin | all apps | Staff screens for all of the above (§4) |
| Read API | 7 endpoints (§3) | Versioned, public, read-only |
| Demo data | `seed_demo_catalogue` (§5) | Labelled, repeatable |

**Not in scope, and not built:**
- checkout reservations (Phase 6);
- maps or geocoding (Phase 7);
- delivery slots, partners or riders (Phase 7);
- the farm profile endpoint `/sources/{slug}` (priority S);
- the frontend screens (frontend session).

## 2. Models and migrations

**D-055 (deleted accounts):**
- `phone` is nullable, unique when present, and must be a Kenyan number when present.
- `phone_hash` holds a keyed HMAC-SHA256 of the old number.
- CHECK constraints:
  - exactly one of phone and hash;
  - hash format;
  - no phone means inactive and not verified.
- `accounts.0005` refuses to be reversed, with a clear message, once any account has been deleted.

**Catalogue:**
- Integer KES prices, with a CHECK that the price is above 0.
- Was-price must be above the price.
- Slugs have a format CHECK and are read-only after creation.
- English and Swahili names.
- Product images:
  - must have alt text;
  - are re-encoded on upload, so extra bytes and GPS metadata are removed;
  - get random file names;
  - are deleted when their row is replaced or deleted.
- Meal kits:
  - each kit item has a quantity above 0;
  - a product appears at most once per kit.
- Trigram search indexes (`pg_trgm`).

**Inventory:**
- `StockLevel`:
  - quantity is never negative (CHECK);
  - the low-stock threshold is capped at 50;
  - a plain save never writes the quantity.
- `StockMovement` is append-only, enforced by a PostgreSQL trigger.
- `services.set_stock` and `services.adjust_stock` lock the row and write the history in the same transaction.
- Every new product gets a stock row automatically.

**Store settings:**
- One row only, created by migration `store.0003`.
- Contains store information and contacts, the homepage announcement and hero texts, the free-delivery threshold and the low-stock default.
- Payment timing (B-5): at least one option must stay on.
- Dispatch point and 42 km fast-delivery radius (B-14).

**Delivery zones:**
- Counties limited to the four in B-8; mode is fast or slots.
- Fee, an optional free-delivery threshold, and an estimated arrival time (fast zones only, CHECK).

**Shared (`apps/core`):**
- Atomic per-IP rate-limit counter.
- No-public-cache-with-cookies middleware.
- Audit middleware that records the staff user on admin pages only.
- Output-only serializer base.
- Stricter pagination.
- 503 when the database is down.

**New migrations:**
- `core.0002`
- `accounts.0004`–`0005`
- `catalogue.0001`–`0002`
- `inventory.0001`–`0003`
- `store.0001`–`0003`
- `delivery.0001`–`0002`

All run forward and in reverse (tested). Details: `../database/DATABASE.md`.

## 3. Endpoints (public, read-only, no sign-in)

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/categories` | Category tabs |
| `GET /api/v1/products` | Shop list, category filter, search and ordering (`?category=&q=&ordering=&page=&page_size=`) |
| `GET /api/v1/products/{slug}` | Product detail |
| `GET /api/v1/meal-kits`, `GET /api/v1/meal-kits/{slug}` | Kits with items, separate total, saving and availability |
| `GET /api/v1/store-settings` | Store information, messages, free-delivery threshold, payment timings |
| `GET /api/v1/delivery-zones` | Zone list for the zone picker |

**Rules for all of these endpoints:**
- **Source of truth:** the backend calculates prices, discounts (rounded down), kit totals and availability.
- **Stock:** shown as a status. The exact count appears only when stock is low.
- **Hidden data:** products, categories, sources and kits that staff have hidden do not appear.
- **Never exposed:** staff-only data.
- **Caching:** `Cache-Control: public, max-age=30` on success, `no-store` on errors, and never on a response that sets a cookie.
- **Rate limit:** 600 requests per minute per IP, using an atomic counter.
- **Errors:** RFC 9457 problem details. Bad input returns 422; a database outage returns 503.

**Contract:** `shared/contracts/openapi.yaml` v0.2.0. It is generated by drf-spectacular, never hand-edited, and drift-checked. The frontend types (`frontend/src/api/schema.d.ts`) were regenerated with openapi-typescript 7.13.0. Frontend CI passes, including the type drift check.

## 4. Django admin

For each model, admin has search, filters and list displays. Read-only fields, inlines (images, kit items) and slug locking are also in place. Prices can be edited straight from the product list.

**Stock:** staff change stock with "Set stock to" or "Add or remove", plus a required reason, through the locked service. The last 10 changes are shown on the page. History rows are read-only for everyone.

**Audit log:** django-auditlog records staff edits with the staff user's name, never their IP address. Each viewer sees only the models they are allowed to view.

**Other admin behaviour:**
- The **Keep as real data** action turns demo rows into real ones (requires change permission and is logged).
- **Permissions:**
  - Staff manage catalogue and stock.
  - Admin also edits store settings and zones.
  - Nobody can delete products or stock rows, or change history.
  - Permissions are added automatically after every migrate.
- **Staff guide:** `../admin/ADMIN_GUIDE.md`, with plain click paths.

## 5. Seed data

```
uv run python manage.py seed_demo_catalogue [--with-store-settings] [--remove]
```

**What it creates:**
- The six launch categories, which are real data from the owner's register.
- 15 products, 3 meal kits and 5 zones taken from the design.
- Every price, stock number, origin and fee is a **sample**. Each is marked `is_demo`, labelled in its description and visible in the API.

**Safety:**
- It is repeatable.
- It never changes rows that staff created (same slug → skipped with a warning).
- `--remove` hides the demo rows and resets only the settings that still hold the demo values.
- It is refused unless `DJANGO_ALLOW_DEMO_SEED` is set, and production settings refuse to start with it set.

## 6. Dependencies added (explained in ADR-0014 items 22–34)

| Package | Version | Kind | Why |
|---|---|---|---|
| Pillow | 13.0.0 | runtime | Image validation and re-encoding for `ImageField` |
| django-auditlog | 3.4.2 | runtime | Audit log of staff edits (ADR-0010, FR-64) |
| Schemathesis | 4.34.4 | development | Property-based contract tests (ADR-0010, ADR-0014 item 10) |

**Not added:**
- django-filter: a small serializer validates the three query parameters instead.
- django-storages and WhiteNoise: these wait for the owner's decisions (KI-023, KI-013).

`pip-audit` found no known vulnerabilities.

## 7. Tests and quality (measured on the final commit)

| Check | Result |
|---|---|
| pytest (PostgreSQL 16, local) | **633 passed, 0 failed.** Phase 3 baseline: 272 |
| Coverage (branch, including the subprocess-run production settings) | **97%** (2,206 statements, 38 missed). CI minimum 85% |
| ruff check / format | Clean |
| `makemigrations --check` | No changes |
| Contract drift test | Pass |
| Schemathesis | Pass (fixed seed, 50 examples per operation, plus explicit checks of 5 response shapes) |
| GitHub CI on the branch | Backend CI, Frontend CI and Secret scan green on each pushed commit. Real-stack CI runs on the pull request |

**Kinds of tests:**
- unit, model and database constraints (raw SQL);
- services, including real parallel-thread tests that fail without the row lock;
- API;
- admin, with password-signed-in Staff, Admin and superuser;
- security: caching, cookies, rate limit, uploads, data exposure, production settings;
- migrations, forward and reverse;
- contract and Schemathesis.

**Cases covered**, all from the owner's list:
- valid and invalid data, missing fields, boundaries, duplicates, invalid prices;
- stock adjustments, negative stock, concurrent updates;
- inactive products;
- search and filters (English, Swahili, typos, wildcards), pagination;
- permission failures and unauthorised access;
- empty catalogue;
- meal kits with unavailable or hidden products;
- invalid requests.

## 8. Reviews and corrections

Six independent reviews ran: architecture, database, API, security, testing and performance. Then a re-review. Full record: `PHASE_4_BACKEND_REVIEW.md`.

**Agent availability:** the two specialist agent types (architecture-critic, security-auditor) **failed to load**, so general-purpose agents ran with the same briefs.

**Findings:**
- **Before corrections:** 0 Critical and 3 High (search not using indexes; two admin permission tests that proved nothing), plus 19 Medium and many Low.
- **After corrections:** all High findings fixed and tested.
- **Re-review:** 7 new findings, none High, fixed or documented.
- **Bug found by the new tests:** the store-settings list page skipped its permission check. Fixed.

**Measured improvements:**
- Search: 224 ms → 7 ms at 30,000 products.
- Parallel rate limit: about 7× over the limit → exact.

## 9. Commits

| Commit | Content |
|---|---|
| `2ab52eb` | D-055 |
| `f78fcf7` | Models, services, admin, audit log |
| `d81dfb1` | Read API, contract, Schemathesis |
| `9654205` | Demo seed |
| `855f4b6` | Corrections from the six reviews |
| `7d1ab0a` | Re-review corrections and documentation |
| (this report) | Completion report and PROJECT_STATE |

Branch: https://github.com/shazzar0137/sokofresh-ecommerce/tree/feature/phase-4-catalogue-slice

## 10. Outstanding issues

**Owner decisions needed:**
- **D-056:** confirm the Phase 4 backend choices (ADR-0014 items 22–34). This includes `tile_tone` (store the card colour in the database, or let the frontend choose it).
- **KI-013 (deployment blocker):** how to serve the admin CSS/JS. Recommended: WhiteNoise.
- **KI-023 (deployment blocker):** media storage on Cloudflare R2. Needs the owner's account.
- **KI-022:** the remaining part, decided with KI-014: a separate rate-limit scope for server-to-server calls, and HTTPS between Next.js and Django.
- **Business values for admin:** the free-delivery threshold, the low-stock number, zone fees and the real dispatch point. These are empty or off until set; the demo values are only samples.

**Planned for later phases:**

| Item | Phase |
|---|---|
| KI-024: move the remaining throttles to the atomic counter | 5 |
| KI-025: separate runtime database role so history cannot be bypassed | 8 |
| `StockMovement.order` and multi-row locking for reservations | 6 |
| `/sources/{slug}` | Later |
| Response compression at the edge | 8 |

Still open from earlier: KI-007 (admin MFA), KI-012, KI-014, KI-015 and KI-020. **No deployment until KI-007, KI-013, KI-014 and KI-023 are closed.**

## 11. Frontend integration instructions

Full list: `shared/documentation/CONTRACTS.md`, points F-9 to F-20.

1. **Use the generated types** from `src/api/schema.d.ts`: `ProductSummary`, `ProductDetail`, `MealKit`, `Category`, `StoreSettings`, `DeliveryZone`. Every field is always present; optional values are `null`.
2. **Cache server-side fetches for 30 s** (`next: { revalidate: 30 }`) for all seven endpoints (F-9).
3. **Map stock by `stock.status`** (F-10). Never compare `quantity_left` on its own: it is `null` unless stock is low.
4. **Display prices and discounts as returned.** Do not recompute them (F-11).
5. **Search box:** send `q` only once it is 2 or more characters. Handle 422 errors by field (F-17).
6. **Pagination:** `next` and `previous` are relative links. Requesting a page past the end gives a 404 (F-16).
7. **Images:** absolute URLs. In development, add `localhost:8000/media` to the `next/image` remote patterns (F-14).
8. **Demo data:** when `is_demo` is true, show the demo-data banner (F-15).
9. **Errors:** handle 429 and 503 using `Retry-After` (F-20).
10. **Local data:** for the home/shop acceptance check (roadmap Phase 4: seeded data at 360/768/1280 px, axe clean), run `seed_demo_catalogue --with-store-settings` on the backend.

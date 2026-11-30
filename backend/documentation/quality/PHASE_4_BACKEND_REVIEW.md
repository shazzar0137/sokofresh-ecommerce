# Phase 4 backend: independent review and corrections

_2026-11-30. Branch `feature/phase-4-catalogue-slice`. Reviewed state: `9654205` (all Phase 4 work up to the demo seed). Corrections: `855f4b6`. Re-review: §5._

## 1. How the review was done

Six reviews ran in parallel as separate Claude agents. Each one saw only the repository and its brief, not how the code was written. Each was read-only and used its own private database.

| Area | Agent type used | Note |
|---|---|---|
| Architecture | general-purpose | The specialist `code-modernization:architecture-critic` agent **failed to load** (same as in Phase 3); a general-purpose agent got the same brief |
| Database and migrations | general-purpose | |
| API and OpenAPI contract | general-purpose | |
| Security and authorization | general-purpose | The specialist `code-modernization:security-auditor` agent **failed to load**; a general-purpose agent got the same brief |
| Testing and edge cases | general-purpose | Ran 27 code mutations to see which ones the tests catch |
| Performance and queries | general-purpose | Measured with 5,000 and then 50,000 products and 300,000 stock movements |

**Environment note.** Several reviewers ran servers and tests at the same time. This used up the local PostgreSQL connection limit (100), and some early probes got errors. The reviewers re-ran affected checks alone. This also became a finding (SEC-3 / PERF-12).

## 2. Result in numbers

| Severity | Found | Fixed in `855f4b6` | Recorded or deferred (with reason) |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 3 (PERF-1, QA-1, QA-2) | 3 | 0 |
| Medium | 19 | 15 | 4 (below) |
| Low / Info | about 60 | most | the rest are recorded in §4 |

One problem that no review named was found by the new tests written for the fixes, and was also fixed: the store-settings list page redirected users who lacked permission to the settings row instead of refusing them (403 now; `apps/store/admin.py`).

## 3. Findings and what was done

Same issue found by several reviewers is grouped on one row.

| ID(s) | Severity | Finding | Done |
|---|---|---|---|
| PERF-1, DB-1, ARC-6, API-4 | High / Medium | Search never used its trigram indexes. It read every product row: 292–435 ms at 50k products. It also gave misleading matches such as `rice` returning "Ripe bananas" and `chai` returning chicken | **Fixed.** Each search condition is now its own indexed lookup, combined with `UNION`:<ul><li>`UPPER()` trigram indexes serve the substring part; the `<%` word operator serves the typo part, with threshold 0.45 set by `SET LOCAL`.</li><li>Typo tolerance applies only to words of 4+ letters, and `q` must be at least 2 characters.</li><li>Category names are searched too, and rank above typo look-alikes.</li></ul>Measured: 7 ms instead of 224 ms for the same query at 30k products. Regression cases for `nyama`, `rice`, `fish`, `kl`, `0%` and `0_0` |
| SEC-1, PERF-2, PERF-3 | Medium | The catalogue rate limit (DRF's cache throttle) lost counts under parallel requests: about 7× the limit got through. It also cost 6 database round trips per request | **Fixed.** Atomic fixed-window counter: one `INSERT … ON CONFLICT … RETURNING` per request (`apps/core/public_api.py`, `core_ratelimitcounter`). Old rows are purged. Tested with 8 parallel clients, and tested per IP. The other throttles still use the old method: **KI-024** (Phase 5) |
| SEC-2, ARC-9, API-3, DB-8, QA-18 | Low / Medium | A meal kit showed a hidden product's name and price, and counted it in the separate total | **Fixed.** Kits containing a hidden product, or a product in a hidden category, are hidden (`selectors.meal_kits`). Test included |
| API-2 | Medium | A response could carry `Set-Cookie` (e.g. after a malformed `csrftoken` cookie) while saying `Cache-Control: public` | **Fixed.** `NoPublicCacheWithCookiesMiddleware`, placed first, turns such responses into `private, no-store`. Tests |
| API-1, API-6, API-5, API-14 | Medium / Low | Always-present fields were optional in the TypeScript types. Admin wording and database limits leaked into the contract. A mixin's docstring was published as an endpoint description. One enum override had no effect | **Fixed.** New `PublicModelSerializer` makes output-only fields read-only and drops staff labels. Public help texts added, detail descriptions written, dead override removed. Contract version 0.2.0. Tests check that every field is required and that no staff wording or database limit appears |
| API-7, API-8 | Low | `page=abc`, `0` or `last` returned 404; `+5` and ` 5` were accepted; a NUL in `q` produced a doubled error | **Fixed.** Malformed `page` or `page_size` → 422; a page past the end is still 404; `q` is a plain CharField |
| API-10, SEC-10 | Low | `next`/`previous` contained the backend's internal host name | **Fixed.** Links are relative. For image URLs, production `DJANGO_MEDIA_URL` must be the public media host (KI-023) |
| API-11 | Low | A database outage returned 500 | **Fixed.** 503 `service_unavailable` with `Retry-After: 5`. Test |
| SEC-4, SEC-11 | Low | Uploads were stored byte for byte, so extra bytes after the image (e.g. HTML) and EXIF data such as GPS were published. Deleted images stayed public | **Fixed.** Pillow re-encodes every upload (same format, upright, no metadata), and the file is deleted after the row is deleted. Tests: polyglot PNG, GPS JPEG, deletion. Production storage and headers: **KI-023** |
| DB-3, SEC-5, ARC-10 | Low | The phone-hash key fell back to the secret key in production | **Fixed.** `prod.py` requires its own `DJANGO_PHONE_HASH_KEY` (50+ characters, different from the secret key). Refusal tests; real-stack CI updated |
| SEC-6, ARC-7 | Low | Production could be seeded with one environment variable. `--remove` deleted zones and kits and left the demo settings | **Fixed.** Production refuses to start with `DJANGO_ALLOW_DEMO_SEED`. `--remove` hides products, kits and zones, and resets only the settings that still hold the demo values. A **Keep as real data** admin action was added. Tests |
| SEC-8, ARC-11 | Info / Low | The public `GET /store-settings` could create the settings row | **Fixed.** The row is created by migration `store.0003`; the public read uses `StoreSettings.current()`, which never writes. Tests |
| SEC-9 | Info | A high low-stock threshold would publish exact stock all the time | **Fixed.** Thresholds are capped at 50 (validator and CHECK) |
| DB-4, ARC-12 | Low | Some rules existed only in forms: tile tone and source kind, blank names, announcement text, and ETA on slot zones | **Fixed.** CHECK constraints added (catalogue `0002`, store `0002`, delivery `0002`). Tests |
| DB-5, QA-14 | Low | Reversing accounts `0004` after any account deletion failed with a raw database error | **Fixed.** Migration `accounts.0005` adds a clear `IrreversibleError` guard. Tests for that, for the trigger being removed and restored on reverse, and for `pg_trgm` |
| DB-6, PERF-4, PERF-7 | Low / Medium | Redundant indexes; the stock history list in admin scanned 300k rows (549 ms) | **Fixed.** Removed the duplicate FK indexes and made the phone-hash index partial. Added `stockmovement_recent_idx` |
| DB-9 | Info | A deleted account could keep `phone_verified=true` | **Fixed.** CHECK added |
| PERF-5 | Medium | Saving the editable product list ran 164 queries | **Fixed.** 25 rows per page (about 80 queries) |
| PERF-8, PERF-9, PERF-10 | Low | List queries loaded unused text and staff-only columns; the meal-kit inline ran an N+1; `adjust_stock` locked twice | **Fixed.** Columns deferred, inline uses `select_related`, single lock |
| ARC-1 | Medium | Business rules for kit pricing, availability and the effective free-delivery threshold sat in serializers and admin | **Fixed.** They now live in `apps/catalogue/services.py`, `inventory.services.is_available` and `DeliveryZone.effective_free_delivery_threshold`, so Phase 5 can reuse them |
| ARC-5 | Low | Shared helpers lived in `catalogue`, creating cross-app imports | **Fixed.** Moved to `apps/core/models.py` and `apps/core/admin_mixins.py` |
| QA-4, SEC-12 | Medium | A stock change that lost a race showed an error **and** "changed successfully", and still saved the threshold | **Fixed.** Nothing is saved, and staff see "Nothing was saved…". Test |
| SEC-7 | Info | Staff could see the audit history of every model | **Fixed.** The audit log is filtered to models the viewer may view. Test |
| QA-1, QA-2, QA-3, QA-5 … QA-17, ARC-14 | High … Low | Weak or missing tests:<ul><li>a rider test that proved nothing;</li><li>"nobody may" rules tested only with users who lacked the permission anyway;</li><li>no test that `post_migrate` really grants permissions;</li><li>kit boundaries;</li><li>Staff 403 cases;</li><li>flush removing groups;</li><li>thread errors hidden in the concurrency tests;</li><li>the `ensure_stock_level` race;</li><li>was-price boundary and list editing;</li><li>detail endpoint with a hidden source;</li><li>kit image;</li><li>per-IP limit;</li><li>LIKE escaping;</li><li>admin pages for zones and settings;</li><li>category delete rule.</li></ul> | **Fixed.** Tests added or rewritten for each, including password-signed-in superusers for the "nobody may" rules (`apps/store/tests/test_admin.py`, `apps/catalogue/tests/test_review_fixes.py`, `apps/inventory/tests/test_services.py`) |
| API-13, QA-19 | Info | Schemathesis checked only one successful detail response per run | **Fixed.** Explicit contract checks for five response shapes: no source, no image, low stock, unavailable kit |
| SEC-3, PERF-12 | Low | Threaded `runserver` with 60-second persistent connections used up all database connections | **Fixed for development** (`CONN_MAX_AGE` 0 in `dev.py`). Production server and pool size: decide with KI-014 (Phase 8) |

## 4. Recorded, not changed (with reasons)

| ID | Severity | Why not changed now | Where recorded |
|---|---|---|---|
| ARC-2 | Medium | KI-022 is only partly solved. A separate scope for server-to-server calls and HTTPS between Next.js and Django depend on the hosting design | KI-022 (owner/Architect, with KI-014) |
| ARC-3, ARC-4 | Medium | Decisions not yet recorded; admin static files and media storage | D-056 (owner confirmation list), KI-013 (raised), KI-023 |
| DB-2 | Medium | The table owner can bypass the history trigger; the fix is a database-role split at deployment | KI-025 (Phase 8) |
| PERF-6 | Medium | Caching the catalogue fetches is frontend work | CONTRACTS.md F-9 |
| DB-7 | Low | A queryset `.update()` on stock would skip the movement; this is enforced as a code rule (the `save()` guard already covers stale objects) | DATABASE.md |
| ARC-8 | Low | `tile_tone` stores a frontend colour name; this needs the owner's view | D-056 |
| ARC-13 | Info | `StockMovement.order` and multi-row locking belong to Phase 6 | §6 of the completion report |
| PERF-11 | Info | Response compression belongs at the edge (Cloudflare) | Phase 8 checklist |
| API-14 (rest) | Info | `/sources/{slug}` (priority S) is not built yet | Pending work |

## 5. Re-review of the corrections

A separate general-purpose agent checked each fix against `855f4b6`. It used its own database, 30,000 realistic product names, parallel processes, mutation copies of the code and malformed image files.

**Result.** 10 of 12 items were fully fixed and 2 partly fixed. It found 7 new findings and no Critical or High ones. The suite passed: 628 tests, 0 failed. Its mutations confirmed that the new tests fail when each fix is reverted (search threshold, kit exclusion, cookie middleware, re-encoding, file deletion, atomic counter, relative links).

| ID | Severity | Finding | Done (commit after `855f4b6`) |
|---|---|---|---|
| RR-1 | Medium | A truncated image passed validation and then crashed admin with a 500 | **Fixed.** The image is fully decoded during validation, and re-encoding errors become form errors. Test |
| RR-2 | Medium | Replacing a product photo left the old file public | **Fixed.** The replace handler now covers product images as well as kits. Test |
| RR-3 | Medium | Staff without change permission could run "Keep as real data", and it was not audited | **Fixed.** The action requires change permission and saves row by row with an admin log entry. Test |
| RR-4 | Low | The contract for `q` dropped the NUL rule and did not mention trimming | **Fixed.** The pattern is documented again and the help text mentions trimming; there is still only one error message |
| RR-5 | Low | JPEG comments survived re-encoding | **Fixed.** All metadata is cleared and only the colour profile is kept. Test |
| RR-6 | Low | Right after a bulk insert, search may scan the table until VACUUM runs | **Documented** (DATABASE.md: run `VACUUM ANALYZE` after imports) |
| RR-7 | Low | After a stock race that saved nothing, admin history still said "Changed" | **Fixed.** No log entry is written. Test |
| RR-8 | Info | Relevance edge cases: "chai" also finds "chapati", and 2-letter category matches return whole categories. Rate-limit counters were kept for 24 hours | **Counters are now purged after 1 hour.** The relevance edge cases are accepted (typo tolerance is a trade-off) |

The re-review also pointed out three weak tests, all fixed:
- The cookie test could pass without a cookie being set. It now asserts the cookie.
- The Schemathesis fixture did not lift the new rate limit. It now does.
- The parallel rate-limit test allows for a minute boundary. This was kept on purpose.

## 6. Gate status

- Critical and High findings: **0 open.**
- Medium findings left open are recorded with an owner and a phase: KI-022 (partly), KI-023, KI-024, KI-025, and KI-013 (raised).
- Final measured results are in the completion report.

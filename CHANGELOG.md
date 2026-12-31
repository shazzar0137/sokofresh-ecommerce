# Changelog

All notable changes to this project are recorded here. Newest entries first.

## [Phase 7 B1 backend payments, ADR-0012, D-107] - 2026-12-31 (`feature/phase-7-payments`, not merged)

### Added
- Customers send the M-Pesa code for a pay-now order (`POST /api/v1/orders/{reference}/payments`, contract v0.5.0); the order waits for staff (`awaiting_verification`) and its stock hold no longer expires; late codes are kept and never revive an order.
- Staff payment queue in admin (Payments → Payments): mark paid (exact amount, sender's name, D-107), found with the wrong amount (refund due), not found (new payment time; the third cancels), reopen; superuser-only move a code and record a refund. Refused codes list. "Payment checkers" group.
- Payment records with database rules (unique codes for good, exact amount, one paid per order, append-only history, never deleted); Pochi number and name in store settings (superuser only, audited).
- PaymentGateway with the manual Pochi gateway; production refuses the test gateway (`DJANGO_PAYMENT_GATEWAY`).

### Fixed (independent reviews before the PR)
- A reopened code found on an order already paid becomes a refund due (it gave an error page).
- Attempts left keep their value after an order ends (reopen, late rejections); a reopened code no longer uses one of the customer's late codes.
- An identical retry after a code was moved answers for the order in the URL (it gave an error page); the same key sent at once for two orders answers 422.
- A code sent just as the payment time ends is always kept (one clock reading per request); a staff decision never waits for a second order while holding a payment.
- Staff safety rules: no decision on your own order; codes another customer also claimed go to the owner; large "wrong amount" and refunds need the owner's statement check; moves stay within one customer's orders; Pochi name changes warn staff; no codes in the admin log.

### Changed
- Contract v0.5.1 (text only): the payment endpoint no longer documents a 501.
- Orders being checked count as open (`max_open_orders`); a paid order that is cancelled becomes refund due.

## [Phase 7 F0 frontend page sizes, D-102] - 2026-12-25 (`feature/phase-7-page-sizes`, not merged)

### Changed
- Every page at or under 170 kB first-view JavaScript, enforced by CI on every page including `/sign-in` and `/checkout` signed in (saved and new address). `/sign-in` 203.0 → 165.2 kB; `/checkout` 173.7 → 166.2 kB (saved address) and 189.3 → 169.8 kB (new address).
- Sign-in uses plain field checks; `react-hook-form`, `@hookform/resolvers` and `zod` removed.
- Checkout steps, the new-address form, the map and error wording download when needed; the map opens on "Set the pin on the map".

### Fixed
- KI-049: a 401 while checkout loads offers Sign in; visible pin feedback; axe on every checkout step.
- The "outside the area" message goes away when the pin moves; the add buttons no longer log "No queryFn was passed" in development.
- A step whose code does not download says so and offers a reload, instead of replacing the whole page.

## [Phase 6 WS-4 frontend, contract v0.4.1] - 2026-12-23 (`feature/phase-6-frontend`, PR #18, not merged)

### Changed
- Checkout follows contract **v0.4.1** (D-101): 409 `too_many_open_orders` explained with the counts and a "See your orders" link; 422 `address_outside_zone` from the quote returns to the address step with the placement message. Mocks follow the v0.4.1 check order and open-order cap.
- Checkout step headings read "… (done)".

### Fixed
- KI-048: a mouse or touch press on a button partly covered by the message box was lost (the box scrolled the button away mid-click); only keyboard focus is now moved clear of it.
- After a quote error answer, a returning connection no longer re-reads the quote and closes a half-filled address; choosing the same address again starts the quote afresh; "1 order" wording.

## [Phase 6 WS-3 backend, decisions D-098/D-099] - 2026-12-22 (`feature/phase-6-backend`, not merged)

### Changed
- Contract **v0.4.1** (D-099): the nine `501 not_implemented` responses removed (enum value kept); the quote answers 400 `basket_empty` and 422 `address_outside_zone` (CD-10: it re-checks county and fast radius like placement); placing an order answers 409 `too_many_open_orders` (with `limit`, `open_orders`, fresh `totals`), checked first among the 409s.
- Overdue unpaid holds now expire lazily before basket adds/changes, the quote and product/meal-kit reads (catalogue at most once per 30 s per process; `DJANGO_LAZY_EXPIRY_CATALOGUE_INTERVAL_SECONDS`) (KI-043).

### Added
- `StoreSettings.max_open_orders` (1–20, default 5), in admin (KI-044).
- Audit log entries for saved-address create/change/delete, with actor, time and id only (KI-041).

### Removed
- The saved-address admin page and the Staff/Admin permission to view saved addresses (revoked on role sync) (KI-045).

## [Phase 6 WS-3 backend, Milestones 1–8] - 2026-12-17 (`feature/phase-6-backend`, not merged)

### Fixed
- Basket merge (RB-1/RB-2): guest lines moved at sign-in now join after the customer's own lines, so a restocked or recounted product never moves units from the customer's lines to a moved line.

### Added
- Contract **v0.4.0 draft** (not agreed): addresses, delivery quote and slots, placing orders (Idempotency-Key, 201/200/422 rules, 409 precedence with fresh totals), order list and detail; new problem codes; the endpoints answer 501 until built.
- `StoreSettings.payment_hold_minutes` (10–120, default 30; A-1, D-093), in admin and `GET /store-settings`.
- Contract v0.4.0 agreed (Architect and owner); per-customer limits on address saves and the quote.
- Order, line, reservation and status-history tables (database rules; history append-only); addresses and delivery slots.
- GeoService (Google Geocoding/Routes behind one interface; fake for development and CI; production refuses the fake).
- Saved addresses API with the server-side pin check; delivery quote and slots; slot admin; demo slots and dispatch point.

### Milestone 8: integration and the four reviews
- Real-stack CI: the race for the last item over real HTTP (`next start` → Django, production settings): ten customers sign in, one order wins, nine get `out_of_stock`.
- Review fixes: a per-customer limit of 10 order placements an hour (`DJANGO_THROTTLE_ORDER_PLACE`, 429); deleting an address while an order is placed with it no longer gives a 500; the order copies slot times from the locked slot row; an idempotency-key clash is a replay or 422, never a 500; no Google call for a customer at the address limit; checkout answers `Cache-Control: private, no-store`; history events use one clock; the Maps key variable is `DJANGO_GOOGLE_MAPS_SERVER_KEY` (plan Appendix A); every held status is shown on the stock page.
- After the QA review: exact-boundary tests (hold end in both database queries, slot cut-off, which order states fill a slot), the HTTP race checks that orders were in flight together, no wall-clock assertions.
- Docs: one authoritative lock-order table (`backend/documentation/database/DATABASE.md`), Phase 6 rows in `SECURITY.md`, staff guide expiry wording corrected; KI-043 (expired holds and the scheduler), KI-044 (open-order cap), KI-045 (staff view of addresses) for owner decisions.

### Added (Milestone 7: order reads and staff admin)
- `GET /api/v1/orders` (newest first, paginated like the catalogue, own orders only) and `GET /api/v1/orders/{reference}` (any letter case, spaces ignored; any other reference 404; history shows status and time only).
- Orders in Django admin: read-only list with filters and search, lines, address with an "Open in Google Maps" link, status history; actions **Start preparing**, **Out for delivery**, **Mark delivered** (`advance_order`) and **Cancel…** with a reason from a fixed list and an optional note (`cancel_order`). Both permissions for Staff and Admin (orders 0005). No add, edit or delete. Each change is in the order history and the admin change log.

### Added (Milestone 6: race for the last item, the exit criterion)
- `apps/orders/tests/test_race_last_item.py`: 10 customers, one thread and one database connection each, CSRF on, released together, for the last unit. A test-only wrapper holds the first lock holder until every other request is queued at the stock lock (no sleeps). Asserts exactly one 201 and nine 409 `out_of_stock`, stock 0, one `order_reserved` movement, no order without its hold, and a stock history that adds up. Runs 20 times (`RACE_RUNS`).
- Deterministic negative control: the same race with the stock lock removed and every request paused after reading stock finds several winners on every run, and the race checks catch it. Removing the real lock from `lock_levels` also makes the race test fail.
- Variations: last unit shared by a kit and a loose item; last slot place; one customer double-submitting with one key.

### Fixed (Milestone 5 review)
- Placement locks the address row (no-key) so a parallel delete cannot cause a 500; a slot removed while placing is `slot_unavailable`, not a 500; reference collisions are matched by constraint name; the placement event time equals the order time; documented why the order row is inserted after the slot lock.

### Added (Milestone 5: placing an order)
- `POST /api/v1/orders` (C-7): checks in the contract's order; idempotency (201 / 200 replay / 422 reused / 400 bad key; refused requests record nothing); the customer's basket row locked first; lazy expiry of overdue holds for the basket's products before any lock; stock read from locked rows only, line by line in basket order (kits count their parts, a line is never shrunk); slot locked last and checked with the quote's rule; order, line snapshots, one reservation per product, placement event and the emptied basket in one transaction; no Google call while placing.

### Added (Milestone 4: holds, release and expiry)
- One status writer (`orders.services.transition`) with one table of allowed changes; it writes the history and, in the same transaction, returns held stock (cancelled, expired) or marks it sold (delivered). Delivered orders cannot be cancelled; expired orders never come back.
- `manage.py expire_unpaid_orders` (by hand now; scheduled in Phase 8) and lazy expiry for placement: one short transaction per order, skipping orders someone else is handling.
- Payment window rule (A-3): payment only while waiting for payment and before the hold end, read after the order lock; expiry checks the opposite under the same lock.
- Stock admin: **Counted on the shelf** replaces "Set stock to"; units held by open orders are shown and subtracted.
- Database trigger: a reservation's release and consumption are set once and never cleared (orders 0004).
- Shelf counts (D-097): staff count before packing; the stock page shows held items by order stage and warns when some belong to orders being packed or on the way.
- Review fixes: one failing order no longer stops expiry (the command exits non-zero); delivery locks stock rows before consuming; `updated_at` moves on status changes; actors are validated and limited per change.

### Security (Milestone 3 reviews)
- A pin change racing another change of the same address can no longer save a pin/zone pair that was never checked: under the row lock the pin and zone are compared with the checked ones, and the check runs again (up to 3 times, then 503 `geo_unavailable`, nothing saved).
- Google errors no longer carry the request URL (and so the Maps key) in the chained exception; logs mask `key=` in URLs; an odd Google answer is a 503, not a 500.
- More database rules: status-history statuses, order `expired` only for pay now, order pin range, stock-movement sign by reason (orders 0003, inventory 0005).
## [Phase 6 WS-1, staff MFA] - 2026-12-16 (`feature/phase-6-staff-mfa`, not merged)

### Added
- Staff two-step sign-in for Django admin (D-031, D-081, D-096, ADR-0015): password, then a 6-digit code emailed to the staff member (django-otp 1.8.1); works once, for 5 minutes; a new code at most once a minute; slower retries after wrong codes.
- One-time recovery codes (10 per person, about 80 random bits, stored only as SHA-256 digests).
- `manage.py staff_mfa enrol | new-codes | reset | status` for the owner on the server (masked phone numbers in the log, names the responsible superuser). A reset or new codes end the person's admin sessions.
- Email settings through Django 6.1 `MAILERS` (`DJANGO_EMAIL_*`, `DJANGO_DEFAULT_FROM_EMAIL`).

### Changed
- A staff admin sign-in lasts 12 hours from sign-in (customers unchanged).
- Production refuses to start unless email is SMTP over TLS/SSL with a sender on the site's own domain.

### Removed
- `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` (KI-007 resolved for development; deployment needs an email provider, KI-039).
## [Phase 6 WS-4, frontend product page and checkout] - 2026-12-17 (branch `feature/phase-6-frontend`, PR to `main`, not merged)

### Added
- Product page `/products/[slug]` (D-084); product cards link to it.
- Checkout `/checkout` for signed-in customers: address (new addresses with a Google map pin, Kenya-only search), delivery time, payment timing, review and Place order, on contract v0.4.0 (D-095).
- Order pages: confirmation, `/orders` and order detail with progress in plain words.
- Header Shop and Meal kits links; "Your orders" in the Account panel.
- `@vis.gl/react-google-maps` 1.10.2 (owner-approved), loaded only when the new-address form opens.

### Changed
- The basket's Checkout button opens the checkout ("Checkout opens soon" removed).
- The checkout page alone allows Google Maps in its security policy.
- The Account panel opens under its button on desktop widths (KI-035b).

## [Phase 6 WS-2, frontend Stage 0] - 2026-12-16 (branch `feature/phase-6-frontend-stage-0`, PR to `main`, not merged)

### Changed
- The JavaScript budget is measured as agreed (first-view scripts, Brotli-11, 170 kB ceiling); CI enforces it (D-094).
- Add buttons load their − n + stepper only when the item is in the basket or on intent; storefront 172.7 → 164.4 kB.

### Fixed
- KI-036: a basket read during sign-in could sign the customer out again or lose the "baskets combined" message; basket reads now wait for the sign-in hold.

## [Phase 5 frontend, integration review §18] - 2026-12-12 (PR #9, not merged)

### Fixed
- Shop: the product total is the server's count, so it no longer changes from page to page when a page drops an invalid record; such a page now says "Some products on this page can’t be shown right now." (replaces the Phase 4 INT-5 adjustment).

### Added
- Mock-store merge test at the 50-line limit (shared line combined, the lines that do not fit named, empty Swahili name sent as null).

## [Phase 5 frontend, integration review addendum] - 2026-12-10 (PR #9, not merged)

### Fixed
- Generated API types keep fields with a default optional (`AddLineRequest.quantity?`), as the contract says (X-1).
- The mock and stub backend combine baskets at sign-in exactly as the backend does (X-2); 13 tests.

## [Phase 5 frontend, Stage B round 1] - 2026-12-09 (branch `feature/phase-5-frontend`, PR #9 open, not merged)

### Fixed
- Header at 200% text: items wrap and Account and Basket stay on screen; the Account panel stays inside the window at every width (R-6).
- An area the basket reports as closed is cleared quietly and not sent again; a refused area has its own message (R-7).
- The delivery-area sheet scrolls as one area, so the last area can be reached on small phones with large text (R-8).
- A failed catalogue refresh no longer replaces the last good answer before it expires (R-12).
- Focus after hiding the merge note, one Escape per action, whole-kit button names, merge-notice counts with a neutral reason (R-13, SB-3).

### Tests
- Real-stack CI fails, instead of skipping, if it cannot sign in (R-9); the real-backend spec is stable when run 3 times locally (R-10); fake-clock test for the renewed sign-in hold (R-11).

## [Phase 5 frontend, Stage A] - 2026-12-08 (branch `feature/phase-5-frontend`, PR #9 open, not merged)

### Added
- Privacy notice on the sign-in page (D-080), read with the Send button; `NEXT_PUBLIC_PRIVACY_POLICY_URL` for the policy link once it exists.
- Basket changes in every open tab wait while a sign-in code is confirmed (FE-2).
- Real-stack CI signs in through the storefront against production-settings Django (FE-1).

### Changed
- Contract v0.3.3: unmerged items shown by their real names; no exact stock number above the low-stock level ("Not all of these are available now", "Not enough in stock for more").

## [Phase 5 frontend] - 2026-12-06 (branch `feature/phase-5-frontend`, PR open, not merged)

### Added
- Sign-in and sign-up by phone and SMS code (`/sign-in`) through allauth headless, with Cloudflare Turnstile; Account menu with the masked number and Sign out; safe return path after sign-in.
- Working basket on the server: Add controls and quantity stepper on product and kit cards, header count and drawer, `/basket` page with warnings (price changed and Review, limited stock, unavailable, merge result, zone no longer served), free-delivery progress, "Checkout opens soon".
- Chosen delivery area sent to the basket; a refused area falls back to the basket's area.
- Stale-while-revalidate cache handler for catalogue data (PERF-1).
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public site key).

### Changed
- First-load JavaScript 169.3 KB (budget 170): live basket, Account menu and message area load as separate chunks.
- One message area for basket results (info clears after 10 s, errors stay until dismissed).
- Buttons wrap at large text; header wraps on phones; kit cards show the Swahili name; product count leaves out dropped items; no-results offers the API's categories.

### Fixed (found in independent review before release)
- Open redirect through dot-segments in the return path (SEC-1, High).

## [Phase 5 backend] - 2026-12-05 to 2026-12-09 (branch `feature/phase-5-backend`, PR #8 open, not merged)

### Integration review §18 (2026-12-12)
- Security: Django 6.1.3 → **6.1.4** (released 2026-12-02; fixes 7 CVEs, two rated High, including SQL injection in the `range` and `in` lookups, CVE-2026-132092). Patch release of the approved dependency; minimum raised to `>=6.1.4`. pip-audit clean; 943 tests pass.
- Fixed: `store-settings.has_demo_data` now follows the public catalogue's visibility rules. A demo product in a hidden category, or a demo kit that is empty or contains a hidden product, no longer turns on the storefront's demo notice. Contract unchanged; 3 new tests (they fail on the old code).

### Stage B round 1 (2026-12-09)
- Merge at sign-in caps every combined or moved line at the stock left after the customer's other lines (kits included); the larger quantity is kept only when sold out; `quantity_capped` counts exactly the lowered lines (R-1). When the item is in stock but the customer's other lines use all of it, a combined line is never raised and a guest-only line is not moved (listed in `items_not_merged`; re-review SB-1).
- Production settings refuse sign-up (S-1) without a delivering SMS backend; the default is pinned off by a test (D-077, R-4).
- Tests: guest basket lifetime for every kind of change, and later session saves don't move the expiry (R-2, R-3).
- Docs: `DJANGO_LOGIN_CODE_LIMIT_IP_DAY`, sign-up comment (D-077), PATCH error examples, ordered contract change log (R-5). SEC-4 recorded as KI-034.

### Stage A (2026-12-08)
- CI-only simulated SMS under production settings (guarded); Real-stack CI signs in, merges and signs out (BE-1).
- Guest basket lives 30 days since its last change (D-078, BE-2).
- Contract v0.3.3: exact stock numbers only at or below the low-stock number (D-079, BE-3); `items_not_merged` with names (BE-4). Inactive zone "ignored with a warning" (BE-12).

### Phase 5 backend (2026-12-05)

### Added
- Basket API (`/api/v1/basket`, lines, zone, review) for guests and customers; merge on sign-in; read-only basket admin; `purge_guest_baskets`.
- Sign-in code request wrapper: Turnstile, atomic per-IP and per-number limits, daily SMS budget; first code creates the account (proposal S-1); `purge_unverified_accounts`.
- Africa's Talking SMS backend (httpx, sandbox/live) and `send_test_sms` for the owner's sandbox check.
- Contract v0.3.0 (basket) and v0.3.1 (price minimums, `store-settings.has_demo_data`).

### Changed
- Anonymous, user, basket and code-request limits use the atomic PostgreSQL counter (KI-024). allauth sign-up, phone verify and code resend routes return 404.
- Search ranks names that start with the search first (FB-4); demo seed no longer sets an announcement (FB-3).

### Fixed
- Hourly cache purge no longer resets day-long counters (SEC-P5-1, found in review before release).
- Image uploads: stored extension follows the real format; colour profiles kept only if valid and small (BSEC-2/3).

## [Phase 4 integration review] - 2026-12-02 (branch `fix/phase-4-integration-review`, PR #6, not merged)

### Fixed
- Storefront empty under production Django settings: server calls now send `X-Forwarded-Proto: https` and the shared storefront key (D-061), with their own rate limit.
- Django admin 500 when saving a product that already had a photo (KI-026).
- Prices clipped at 200% text size; free-delivery promise when zones differ; demo prices now marked on cards; slug length 80; bidi controls removed from search; WhatsApp link; audit-log search.

### Added
- Production refuses a missing/weak storefront key, a weak phone-hash key and a non-https media URL.
- Real-stack CI renders the pages, compares prices with the API and runs the real-backend browser tests.
- Demo zones follow the per-zone fast/slots choice (D-062). cross-spawn 7.1.2.

## [Phase 4 backend] - 2026-11-30 (PR #4, merged)

### Added
- D-055 phone deletion design; catalogue, inventory, store settings, delivery zones; Django admin with audit log; 7 public read endpoints with English/Swahili search; demo seed; contract v0.2.0 (`backend/documentation/quality/PHASE_4_BACKEND_COMPLETION_REPORT.md`).

## [Phase 4 frontend] - 2026-12-01 (branch `feature/phase-4-catalogue-slice`, PR #5, not merged)

### Added
- Customer storefront against the real API: header (store-settings messages, delivery-area picker from the zones API, search with suggestions keeping `?q=`), home page in design order, `/shop` with URL state (search, category, sort, page), `/meal-kits`, `/search` redirect, demo-data notice, footer from store settings.
- Catalogue data layer: 30-second shared server cache (F-9), catalogue mapper that drops misleading data, image origin allow-list (`MEDIA_ORIGINS`).
- Tests: 570 Vitest (incl. runtime contract validation of mock responses), Playwright catalogue/accessibility/responsive/visual specs (244 passing over two runs), opt-in real-backend spec; Real-stack CI seeds and checks the catalogue.
- Docs: `frontend/documentation/accessibility/ACCESSIBILITY.md`, Phase 4 review and completion reports.

### Changed
- Add controls never claim success until the Phase 5 basket exists (one shared notice); basket page says ordering opens soon.
- Bricolage heading font fixed at weight 800 (41 → 22 KB). `js-yaml` pinned as a direct dev dependency (version already in the lockfile).

### Fixed
- `npm run dev` could not compile MSW for server rendering.

## [Phase 3 integration review] - 2026-11-27 (branch `fix/phase-3-integration-review`, PR #2, merged 2026-11-27)

### Fixed
- Production settings require `DJANGO_CSRF_TRUSTED_ORIGINS` (sign-in through the Next.js rewrite failed CSRF, KI-019), validated with `urllib`; `ALLOWED_HOSTS` refuses wildcards.
- Django admin login limits password attempts per IP and per account (normalised phone number), recorded before the password check.
- allauth's API password login and password re-authentication routes are shadowed (404).
- Frontend phone check matches the backend's Kenyan mobile ranges.

### Added
- Production refuses to start without `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA=true` until admin MFA exists (Phase 5).
- Real-stack CI workflow and `tests/end-to-end/real-stack-smoke.sh` (real Django with production settings behind `next start`).
- Backend tests: real `prod.py` CSRF check; allauth contract values pinned against `frontend/src/api/csrf.ts`.
- Backend coverage in CI: 85% minimum, branch coverage, subprocess-run settings measured.
- `docs/reviews/PHASE_3_INDEPENDENT_REVIEW.md`.

### Changed
- CI: no path filters on pull requests; runs on `main` are never cancelled.
- Stale documentation corrected (README, PROJECT_STATUS, architecture, tests README, testing strategy, decisions file, security docs); PROJECT_STATE updated; ADR-0014 and D-046 confirmed by the owner.

## [Phase 3 frontend] - 2026-11-27 (branch `feature/phase-3-foundations`)

### Added
- Next.js 16.4.6 App Router frontend in `frontend/` (TypeScript, Tailwind v4, shadcn/ui pattern, TanStack Query, openapi-fetch, React Hook Form + Zod, MSW for development).
- Design tokens and self-hosted fonts from the design PDF/Figma; foundation components; typed API client from the shared contract; security headers; same-origin rewrites.
- 343 Vitest and 53 Playwright tests; frontend CI workflow (green on GitHub); production-build check with a JavaScript budget.
- Docs: frontend README, architecture, design tokens, components, testing, security, review report; `PHASE_3_FRONTEND_COMPLETION_REPORT.md`; `docs/FUTURE_UPDATES.md`.

### Changed
- KI-003 resolved (empty `src/pages/`, `src/routes/` removed). Backend SECURITY.md client-IP claim corrected (KI-014).

### Reviewed
- 5 independent reviewers + re-reviews; 2 High (one fixed, one recorded as deployment blocker KI-014). Report: `frontend/documentation/quality/FRONTEND_REVIEW_REPORT.md`.

## [Phase 3 backend review] - 2026-11-27 (branch `feature/phase-3-foundations`)

### Reviewed
- Independent review by 6 specialist subagents and 3 re-reviewers: 100 findings (12 High = 10 distinct issues), all High fixed and re-verified. Report: `backend/documentation/quality/BACKEND_REVIEW_REPORT.md`.

### Fixed (highlights)
- Staff can no longer sign in with an SMS code; admin requires a password sign-in on its own page.
- Sign-up closed until Phase 5 (it crashed and revealed registered numbers).
- Rate limits can no longer be bypassed with a spoofed `X-Forwarded-For` or reset by flooding the cache.
- 401 for not signed in; health check not throttled; JSON errors on API paths only; linear-time log redaction covering tracebacks.
- Tests: 89 → 211; coverage 94%.

### Added
- `apps/core/admin_site.py`, `apps/core/authentication.py`, `purge_expired_cache` command, migrations `core.0001`, `accounts.0003`, `.github/workflows/secret-scan.yml`, `.gitleaks.toml`, ADR-0014 items 13–21.

## [Phase 3 backend foundations] - 2026-11-26 (branch `feature/phase-3-foundations`)

### Added
- Django 6.1.3 backend with uv (Python 3.13): settings split, ten apps, phone-based custom user model and role groups, allauth headless phone-code sign-in foundation, RFC 9457 errors, `GET /api/v1/health`, outbound-HTTP allow list, log redaction.
- Generated OpenAPI contract `shared/contracts/openapi.yaml` with drift check; shared phone-number fixtures.
- 89 backend tests (all passing on PostgreSQL); backend CI workflow (lint, tests, pip-audit, gitleaks).
- ADR-0014; backend developer guide, API, database and security docs; `shared/documentation/CONTRACTS.md`; `PHASE_3_BACKEND_COMPLETION_REPORT.md`.

### Removed
- Empty `backend/src/` layer folders (ADR-0011 item 4).

### Notes
- Branch not yet on GitHub (KI-005): delivered as `tmp/phase-3-foundations.bundle` for the owner to push.

## [Phase 2 follow-up] - 2026-11-26 (owner answers, Google Maps)

### Added
- ADR-0013: Google Maps Platform (Places Autocomplete + confirmed pin, Geocoding, Routes, Maps URLs); fast delivery = 42 km radius from a configurable dispatch point.
- Frontend amendments A-11 to A-14; backend amendments B-12 to B-16 (GeoService, location fields, DeliveryPartner, `/delivery/quote`).
- Requirements v0.3: FR-54 (map address capture), FR-52 delivery partner riders, answers Q1/Q4/Q7/Q8.

### Changed
- System architecture, roadmap, testing strategy, security outline, research addendum, technology list and PROJECT_STATE updated.

### Removed
- Empty folders `frontend/public/assets/` and `tests/stress/` (KI-001 resolved).

## [Phase 2 complete] - 2026-11-26 (architecture approval)

### Added
- `docs/architecture/TECHNICAL_ARCHITECTURE_PROPOSAL_2026-11.md` (approved), ADR-0010, ADR-0011, ADR-0012, `docs/testing/TESTING_STRATEGY.md`, research addendum (Pochi la Biashara, Pesapal, hosting terms).

### Changed
- ADR-0005 accepted; ADR-0007 accepted as revised; ADR-0001 and 0004 amended by 0011; ADR-0006 amended by 0012.
- `SYSTEM_ARCHITECTURE.md` and `IMPLEMENTATION_ROADMAP.md` rewritten as approved baselines.
- Requirements v0.2: owner answers; FR-25 merged into FR-40; FR-30/31/32/61 updated; new FR-35 (payment-timing switch).
- Frontend analysis amendments A-1 to A-10; backend analysis accepted with amendments B-1 to B-11.
- Root, frontend, backend and shared READMEs updated; testing and security outlines point to the approved documents.
- PROJECT_STATE synchronised; KI-002 text corrected; KI-004 added (Pochi has no API).

## [Phase 2, earlier] - 2026-11-26

### Added
- `docs/research/TECHNOLOGY_RESEARCH_2026-11.md`: technology research with sources.
- `docs/requirements/REQUIREMENTS_BASELINE.md`: draft functional and non-functional requirements.
- `docs/architecture/SYSTEM_ARCHITECTURE.md`: proposed architecture.
- `docs/IMPLEMENTATION_ROADMAP.md`: proposed phased roadmap.
- ADR-0001 to ADR-0008 (status: Proposed).
- `frontend/documentation/architecture/FRONTEND_ANALYSIS_2026-11.md`: frontend first-assignment analysis (Proposed).
- `backend/documentation/architecture/BACKEND_ANALYSIS_2026-11.md`: backend first-assignment analysis (Proposed).

### Decided
- Accepted: ADR-0001 (Next.js + React + TypeScript), ADR-0002 (Django + DRF), ADR-0003 (PostgreSQL), ADR-0004 (REST + OpenAPI), ADR-0008 (Django admin first).
- Accepted with modifications: ADR-0006 (Daraja sandbox now; production provider deferred).
- Accepted: ADR-0009 (frontend supporting libraries) and the frontend analysis; server-side basket for all visitors; one placeholder testimonial, to be deleted before launch.
- Decided: delivery promise (fast zones + slot zones); new Beverages (Vinywaji) category.
- Added `docs/business-requirements/PRODUCT_CATEGORIES.md` (category and product register); FR-01 and FR-50 updated.
- Still proposed: ADR-0005, ADR-0007.

### Notes
- No application code created.
- KI-002 resolved: design PDF and Figma file now in `assets/design-references/`.

## [Phase 1] - 2026-11-26

### Added
- Monorepo directory structure: `frontend/`, `backend/`, `shared/`, `security/`, `tests/`, `infrastructure/`, `docs/`, `assets/`, `scripts/`, `tools/`, `logs/`, `PROJECT_STATE/`.
- Root documentation, `PROJECT_STATE/` continuity files, ADR guide, testing strategy outline, security planning outline and design reference notes.
- Repository hygiene files: `.gitignore`, `.editorconfig`, `.gitattributes`.

### Notes
- No application code, dependencies or framework configuration were created.
- An empty directory skeleton already existed at this path (created 2026-11-20). It was kept as found and completed.

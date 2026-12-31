# 01 Current State

> **2026-12-31 (verified on `feature/phase-7-payments`, B1, not merged):** payments are built: `POST /orders/{reference}/payments` (no longer 501), order status `awaiting_verification`, payment records with database rules, the staff queue in admin (Payment checkers; refunds and moves superuser-only), the manual Pochi gateway. Backend 1628 tests pass on PostgreSQL 16. Pay now stays switched off in store settings until the owner turns it on (P7-2).

> **2026-12-25 (verified on `feature/phase-7-page-sizes`, F0, not merged):** every page is at or under 170 kB first-view JavaScript (sign-in 165.2, checkout 166.2 with a saved address and 169.8 with a new one) and CI enforces it on every page, including signed-in checkout. The checkout map opens on a tap; later steps download on demand. KI-049 fixed. Vitest 942, Playwright 254 passed. Payments still not built.
> **2026-12-25 (verified, `main` = `3dba83f`):** Phase 6 is complete and closed: PR #20, #21 and #22 merged, CI green, local acceptance passed. The map works on the owner's machine with a Google demo key; a standard key with billing is needed before go-live. Payments, riders, order messages and account deletion are **not built**; they are planned in `docs/PHASE_7_PLAN.md`. Not deployable.

> **2026-12-23 (verified, `main` = `fba4d1e`):** Phase 6 checkout and orders are on `main` and pass the exit requirements against real PostgreSQL and over HTTP. PR #20 (review fixes, contract v0.4.2) is open, not merged. Older notes below that say "not merged" for PR #15 to #19 are history. Real Google, SMS and payment are not live. Not deployable.

> **2026-12-23 (verified on `feature/phase-6-frontend`, PR #18, not merged):** `main` (WS-3, contract v0.4.1) is merged into the WS-4 branch. Checkout and orders are now **verified against the real backend** under production settings (real-backend spec 11/11, local stack; Real-stack CI runs it too). The new v0.4.1 answers are handled. KI-048 is fixed. Vitest 915. Not deployable.
> **2026-12-17 (verified on `feature/phase-6-frontend`, not merged):** the frontend has a product page, checkout (signed in, Maps on the address step only) and order pages on contract v0.4.0. They are verified against the mocks only (contract tests, Vitest 891, Playwright). They are **not** verified against the real backend yet, because the checkout routes are in WS-3, not merged. Not deployable.
_Branch `feature/phase-6-backend` (WS-3, not merged, 2026-12-17; D-098/D-099 built 2026-12-22: contract **v0.4.1**, lazy expiry, open-order cap 5, no saved-address admin, address audit, store 0005, backend 1429 passed): RB-1/RB-2 fixed; contract v0.4.0 **agreed**; built: order tables, status transitions with stock release/consume and expiry (`expire_unpaid_orders`), shelf-count stock form, addresses API, quote, slots, GeoService, slot admin, `payment_hold_minutes`; `POST /orders` places orders; order list and detail; staff order admin with actions. Migrations delivery 0003, orders 0001–0005, inventory 0004–0005, store 0004. Backend 1394 passed; HTTP race in Real-stack CI (race for the last item: 20/20 runs) (2026-12-18, main merged in). Main unchanged below._
_Branch `feature/phase-6-staff-mfa` (WS-1, not merged, 2026-12-16): staff admin two-step sign-in with emailed codes built and tested (999 backend tests passed); see 00_HANDOVER. Main unchanged below._

_Last verified: 2026-12-16 (`origin/main` = `45c21cc`, PR #12 Phase 5 closeout docs on top of `5487b34`: Phase 5 merged by the owner on 2026-12-14 via PR #8, #11, #10; Phase 5 closed 2026-12-16. Report: `docs/PHASE_5_COMPLETION_REPORT.md`)_

## Verified on disk

| Item | State |
|---|---|
| Project path | `C:\Users\danie\OneDrive\Documents\sokofresh-ecommerce` |
| Directory structure | All 182 Phase 1 directories exist; the two unspecified pre-existing folders were removed (KI-001 resolved) |
| Design reference | `assets/design-references/`: PDF (3,389,791 bytes) and `.fig` file |
| Requirements | `docs/requirements/REQUIREMENTS_BASELINE.md` v0.3 (owner answers recorded) |
| Architecture | `docs/architecture/SYSTEM_ARCHITECTURE.md` (approved baseline); `TECHNICAL_ARCHITECTURE_PROPOSAL_2026-11.md` (approved decision record) |
| ADRs | 0001–0013: all Accepted (0001, 0004 amended by 0011; 0006 amended by 0012; 0007 accepted as revised). 0014 (backend foundation choices): Accepted, owner confirmed 2026-11-27 (D-052) |
| Frontend design | `frontend/documentation/architecture/FRONTEND_ANALYSIS_2026-11.md` (accepted, amendments A-1 to A-14) |
| Backend design | `backend/documentation/architecture/BACKEND_ANALYSIS_2026-11.md` (accepted, amendments B-1 to B-16) |
| Testing | `docs/testing/TESTING_STRATEGY.md` (approved) |
| Roadmap | `docs/IMPLEMENTATION_ROADMAP.md` (approved) |
| Git | `origin/main` = `45c21cc`. Merged: PR #1–#8, #10, #11, #12 (Phase 5 closeout docs) (Phase 3, Phase 4, Phase 5 plan, Phase 5 backend, frontend and reviews). PR #9 was merged into `feature/phase-5-backend`; its reviewed head reached `main` through PR #11 (review §19). CI on `5487b34`: Real-stack and Secret scan green; Real-stack on `1eda75e` failed once on a flaky test (KI-036) |

## Phase 5 frontend (merged to `main` via PR #11, 2026-12-14; head `bfc4e5c`; report `frontend/documentation/quality/PHASE_5_FRONTEND_COMPLETION_REPORT.md`)

| Area | State (verified by tests on the branch, 2026-12-06/07) |
|---|---|
| Sign-in | `/sign-in`: phone → code via allauth headless, Turnstile (`X-Turnstile-Token`), countdown and resend, safe return path, full page load after success; Account menu with masked number and Sign out |
| Basket | Server basket only (TanStack Query `["basket"]`, confirmed writes, D-071): Add/stepper on cards, header count + drawer, `/basket`, warnings (price change + Review, limited stock, unavailable, merge, zone no longer served), free-delivery progress, "Checkout opens soon"; delivery area sent to the basket |
| Performance | **WS-2 branch (not merged), D-094:** first-view JS 164.4 kB Brotli-11 on `/`, `/shop`, `/meal-kits` (ceiling 170, target 165; plan §7 metric, 1 kB = 1000 bytes); `/basket` 170.8, `/sign-in` 213.8 reported. On `main`: 172.7 kB by that metric; old metric 169.8 KB gzip (D-072); stale-while-revalidate catalogue cache (D-073) |
| Security | CSP widened for Turnstile on `/sign-in` only (D-070); SEC-1 open redirect fixed |
| Stage A (2026-12-08) | Backend branch merged in; sign-in tested against production-settings Django in Real-stack CI (FE-1); sign-in hold in all tabs (FE-2); contract v0.3.3 (FE-3); privacy notice on sign-in (FE-4) |
| Tests | Final head `bfc4e5c` (fresh CI): **801 Vitest**, Playwright **184 passed / 44 skipped** (opt-in), Real-stack real-backend **10 passed**, budget 169.8 / 170 KB. History: 799 (§16), 785 (Stage B round 1), 779 (Stage A) |
| Not built | Account deletion (Phase 7, D-082), product detail page (Phase 6, D-084), checkout (Phase 6) |

## Phase 5 backend (merged to `main` via PR #8, 2026-12-14; head `b730a88`; report `backend/documentation/quality/PHASE_5_BACKEND_COMPLETION_REPORT.md`)

| Area | State (verified by tests on the branch) |
|---|---|
| Basket | `apps/basket`: guest and customer baskets, 5 endpoints (`/api/v1/basket…`), prices from the catalogue, aggregate stock (kits count items, shared stock allocated in basket order), 99/line and 50 lines (API + DB trigger), warnings, delivery fee/free threshold, merge on sign-in (D-064), CSRF for guests, read-only admin, `purge_guest_baskets` |
| Sign-in | Code-request wrapper: 300/min IP cap → Turnstile → 30/min IP → 3/10 min and 10/day per number → SMS provider + daily budget → pending account (S-1, approved D-077; off in production until live SMS, enforced by `prod.py`) → allauth. allauth sign-up/verify/resend 404. `purge_unverified_accounts` |
| SMS | `AfricasTalkingSmsBackend` (httpx, sandbox/live by env, no double send), daily budget (Nairobi day), `send_test_sms`. Not live: production default is still `DisabledSmsBackend` |
| Contract | **v0.3.3** (basket; FB-1 minimums; FB-2 `has_demo_data`; D-079 stock numbers; `items_not_merged` with names); sign-in flow in CONTRACTS.md |
| Tests | Backend **944 passed** on the final head `b730a88` (fresh CI); Real-stack CI signs in, merges and signs out under production settings (CI-only simulated SMS). Django **6.1.4** (security release, review §18 Z-1) |
| Base | On `main` since `0136a3a` (PR #8) |
| Defaults | Account creation on first code (S-1, D-077) **off in production until live SMS**; `prod.py` refuses it without Africa's Talking (live) or the CI simulated backend; on in dev/tests. SMS backend still `DisabledSmsBackend` |

## Phase 3 as merged to `main` (PR #1; integration review: `docs/reviews/PHASE_3_INDEPENDENT_REVIEW.md`)

| Item | State |
|---|---|
| Backend project | `backend/`: uv (Python 3.13), Django 6.1.3, DRF 3.18.3, drf-spectacular 0.30.0, allauth 65.23.0, django-tasks-db 0.13.0; `config/settings/{base,dev,test,prod}.py` |
| Apps | Ten apps in `backend/apps/`; code in `core`, `accounts`, `notifications` only |
| Custom user model | `accounts.User` (phone login, E.164 CHECK, optional unique email); migrations `accounts.0001`, `0002` (role groups) |
| Sign-in | allauth headless phone + code for existing **customer** accounts; sign-up closed; staff refused code sign-in; admin requires password sign-in on the admin page; unused allauth routes shadowed; SMS: console (dev), in-memory (tests), refusing (prod) |
| API | `GET /api/v1/health`; RFC 9457 errors; contract `shared/contracts/openapi.yaml` generated, drift-checked |
| Tests | **272** pytest tests at the Phase 3 merge (PostgreSQL 16.15, 2026-11-27; 633 after PR #4); branch coverage 96% including the subprocess-run production settings (CI minimum 85%); ruff clean; pip-audit: no known vulnerabilities |
| Independent review | Done 2026-11-27: `backend/documentation/quality/BACKEND_REVIEW_REPORT.md`. All High findings fixed and re-reviewed; 4 Medium items open (KI-011, KI-012, KI-013, API-4) |
| Backend CI | `.github/workflows/backend-ci.yml` and `secret-scan.yml`: passed on GitHub 2026-11-27 |
| Docs | backend README, developer guide, API, database, security docs; ADR-0014; `PHASE_3_BACKEND_COMPLETION_REPORT.md` |
| Frontend app | `frontend/`: Next.js 16.4.6 (App Router, `cacheComponents`), React 19.3.1, TypeScript 5.9.3, Tailwind 4.3.3, radix-ui, TanStack Query 5, openapi-fetch 0.17 + generated `src/api/schema.d.ts`, React Hook Form + Zod 4, MSW 3 (dev only); npm, Node 24; `src/pages/` and `src/routes/` removed (KI-003 resolved) |
| Frontend routes | `/` (home: hero with delivery area, trust strip, meal kits, categories and products, reasons, placeholder testimonial in development only), `/shop` (search, category, sort, pagination in the address), `/meal-kits`, `/search` → `/shop` redirect, `/basket` (placeholder: ordering opens in Phase 5), `/design-system` (404 in production), 404, error boundaries. All catalogue data from the real API (server-rendered, 30 s shared cache); no product detail page yet |
| Frontend tests | **570** Vitest (unit, component, integration with MSW incl. Server Components, runtime contract validation of mocks, jsdom axe; coverage 97.2% / 93.6% branches) + Playwright **244 passed over two runs** (catalogue, accessibility, responsive incl. 200% text and CLS, visual baselines, rewrites, production build) + opt-in real-backend spec (passed locally against seeded Django). Production check 167.7 KB / 170 KB |
| CI | Backend CI, Frontend CI, Secret scan and **Real-stack CI** (real Django with production settings behind `next start`, `tests/end-to-end/real-stack-smoke.sh`) all green (Phase 3 at `809964b`; PR #6 at `0b9e419`); no path filters on pull requests |
| Frontend review | Phase 3: `frontend/documentation/quality/FRONTEND_REVIEW_REPORT.md`; Phase 4: `PHASE_4_FRONTEND_REVIEW.md` (6 reviews + re-review, no Critical/High open) and `PHASE_4_FRONTEND_COMPLETION_REPORT.md` |

## Phase 4 integration corrections (PR #6, merged 2026-12-04 via PR #5; report `docs/reviews/PHASE_4_INTEGRATION_REVIEW.md`)

| Item | State |
|---|---|
| D-061 | Server calls send `X-Forwarded-Proto: https` + `X-SokoFresh-Storefront-Key`; Django `catalogue_storefront` bucket 6000/min; production refuses weak key and non-https media URL |
| Fixes | Admin save with photo (KI-026), 200% text, free-delivery promise, demo-price marks, slug 80, bidi, wa.me, audit-log search, cross-spawn 7.1.2, demo zones (D-062) |
| Tests | Backend **664** passed, 97% coverage; frontend **584** Vitest, Playwright 116 passed / 34 skipped (stub) + 7 real-backend (production settings); smoke all PASS; npm audit 0 |
| CI | Frontend, Backend, Secret scan and Real-stack CI (now with rendered-content checks and real-backend Playwright) green on `0b9e419` |

## Phase 4 backend (merged to `main` in PR #4; report: `backend/documentation/quality/PHASE_4_BACKEND_COMPLETION_REPORT.md`)

| Item | State |
|---|---|
| D-055 | Implemented: nullable phone + `phone_hash`, CHECKs, `accounts.services.clear_phone_for_deletion`, migrations `accounts.0004`–`0005` |
| Models | `catalogue` (Category, Source, Product, ProductImage, MealKit, MealKitItem), `inventory` (StockLevel, StockMovement append-only via trigger), `store` (StoreSettings, one row), `delivery` (DeliveryZone), `core` (RateLimitCounter) |
| Services | `inventory.services` (locked set/adjust, stock view), `catalogue.services` (kit pricing and availability), `catalogue.selectors` (indexed search) |
| Admin | All Phase 4 models; stock changed only via the service-backed form; audit log (django-auditlog, no IP); role permissions synced after migrate; staff guide `backend/documentation/admin/ADMIN_GUIDE.md` |
| API | 7 public read endpoints (`categories`, `products`, `products/{slug}`, `meal-kits`, `meal-kits/{slug}`, `store-settings`, `delivery-zones`); cacheable 30 s; atomic per-IP limit 600/min; contract v0.2.0; frontend `schema.d.ts` regenerated |
| Seed | `seed_demo_catalogue` (labelled sample data, repeatable, never changes staff rows; refused in production) |
| Dependencies added | Pillow 13.0.0, django-auditlog 3.4.2; Schemathesis 4.34.4 (dev) |
| Tests | **633** passing, branch coverage **97%**, ruff clean, pip-audit clean, `makemigrations --check` clean |
| Reviews | 6 independent reviews + re-review (`backend/documentation/quality/PHASE_4_BACKEND_REVIEW.md`); no open Critical/High |

## Not implemented (nothing below exists)

- Frontend storefront features still to build: product detail page, checkout and address picker (Maps), order confirmation and tracking (Phase 6); rider screens (Phase 7). Basket and sign-in exist (Phase 5).
- Orders, delivery slots/quote, `GeoService` (Phase 6); payments and riders (Phase 7); farm profile endpoint `/sources/{slug}`.
- Production static/media serving (KI-013, KI-023).
- Live SMS (backend on `main`, not switched on; needs the live-SMS hardening items and O-4), staff MFA (D-081: built on the WS-1 branch, emailed codes, D-096; needs an email provider before deployment, KI-039), account deletion request (D-082, Phase 7).
- Any hosting, Neon database, or third-party account set up by Claude.

## Pre-existing content

Before Phase 1, an empty directory skeleton (90 directories, no files, dated 2026-11-20) existed at this path and was kept; its two folders outside the specification were removed on 2026-11-26 at the owner's request (KI-001).

# 01 Current State

_Last verified: 2026-12-07 (Phase 5 frontend on `feature/phase-5-frontend`, PR open. Earlier: 2026-12-05, `origin/main` = `583a62f`: Phase 4 complete (PR #4 backend, PR #6 integration corrections merged into PR #5, PR #5 storefront merged 2026-12-04); all 8 CI checks green on `main`. Phase 5 backend on `feature/phase-5-backend`, PR #8 open and not merged; frontend Phase 5 not verified from this session)_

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
| Git | `origin/main` = `e9c9183`: PR #1 and PR #2 (Phase 3, merged 2026-11-27) and PR #4 (Phase 4 backend, merged 2026-11-30). Open: PR #5 (Phase 4 frontend) and PR #6 (Phase 4 integration corrections, base `feature/phase-4-catalogue-slice`). Ruleset "Protect main" active: no deletion, no force push, PR required (0 approvals), required check *Secret scan (gitleaks)* only (KI-020: seven more to add). The owner's local folder was updated to `0e6c91d` with `git pull` on 2026-11-27 (KI-021 resolved; some empty old folders remain, harmless) |

## Phase 5 frontend (branch `feature/phase-5-frontend`, PR open, not merged; report `frontend/documentation/quality/PHASE_5_FRONTEND_COMPLETION_REPORT.md`)

| Area | State (verified by tests on the branch, 2026-12-06/07) |
|---|---|
| Sign-in | `/sign-in`: phone → code via allauth headless, Turnstile (`X-Turnstile-Token`), countdown and resend, safe return path, full page load after success; Account menu with masked number and Sign out |
| Basket | Server basket only (TanStack Query `["basket"]`, confirmed writes, D-071): Add/stepper on cards, header count + drawer, `/basket`, warnings (price change + Review, limited stock, unavailable, merge, zone no longer served), free-delivery progress, "Checkout opens soon"; delivery area sent to the basket |
| Performance | First load 169.7 KB gzip (budget 170, D-072; 0.3 KB left); stale-while-revalidate catalogue cache (D-073) |
| Security | CSP widened for Turnstile on `/sign-in` only (D-070); SEC-1 open redirect fixed |
| Stage A (2026-12-08) | Backend branch merged in; sign-in tested against production-settings Django in Real-stack CI (FE-1); sign-in hold in all tabs (FE-2); contract v0.3.3 (FE-3); privacy notice on sign-in (FE-4) |
| Tests | 779 Vitest (Stage A); before Stage A: 760 Vitest; Playwright 183 passed / 31 skipped (opt-in), incl. a release-gate test at 360–1440 px; Frontend CI and Secret scan green |
| Not built | Account deletion (F-11, waits for P5-DEL), product detail page, checkout |

## Phase 5 backend (branch `feature/phase-5-backend`, PR open, not merged; report `backend/documentation/quality/PHASE_5_BACKEND_COMPLETION_REPORT.md`)

| Area | State (verified by tests on the branch) |
|---|---|
| Basket | `apps/basket`: guest and customer baskets, 5 endpoints (`/api/v1/basket…`), prices from the catalogue, aggregate stock (kits count items, shared stock allocated in basket order), 99/line and 50 lines (API + DB trigger), warnings, delivery fee/free threshold, merge on sign-in (D-064), CSRF for guests, read-only admin, `purge_guest_baskets` |
| Sign-in | Code-request wrapper: 300/min IP cap → Turnstile → 30/min IP → 3/10 min and 10/day per number → SMS provider + daily budget → pending account (S-1, proposed) → allauth. allauth sign-up/verify/resend 404. `purge_unverified_accounts` |
| SMS | `AfricasTalkingSmsBackend` (httpx, sandbox/live by env, no double send), daily budget (Nairobi day), `send_test_sms`. Not live: production default is still `DisabledSmsBackend` |
| Contract | v0.3.1 (basket; FB-1 minimums; FB-2 `has_demo_data`); sign-in flow in CONTRACTS.md |
| Tests | Backend: see the completion report for the final count on the PR head; frontend 584 Vitest passing after contract regeneration; Real-stack CI green on PR #8 |
| Defaults | Account creation on first code (S-1) **off in production** until approved, on in dev/tests; SMS backend still `DisabledSmsBackend` |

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

- Frontend storefront features still to build: product detail page, basket (Phase 5; Add buttons say ordering opens soon), sign-in, checkout and address picker (Maps), tracking, rider screens.
- Orders, payments, delivery slots/quote and riders (Phase 5 onward); farm profile endpoint `/sources/{slug}`.
- Production static/media serving (KI-013, KI-023).
- Live SMS (backend exists on the Phase 5 branch; owner decision), staff MFA and account deletion request (P5-MFA, P5-DEL: not confirmed by the owner).
- Any hosting, Neon database, or third-party account set up by Claude.

## Pre-existing content

Before Phase 1, an empty directory skeleton (90 directories, no files, dated 2026-11-20) existed at this path and was kept; its two folders outside the specification were removed on 2026-11-26 at the owner's request (KI-001).

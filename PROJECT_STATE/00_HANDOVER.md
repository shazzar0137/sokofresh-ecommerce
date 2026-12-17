# 00 Handover

_Last updated: 2026-12-17 (WS-2 merged, PR #16, `main` = `39c74bf`; WS-4 frontend on `feature/phase-6-frontend`, PR to `main` not merged)_

> **2026-12-17, Phase 6 WS-4 frontend (branch `feature/phase-6-frontend`, PR to `main`):**
> - **Built:** product page `/products/[slug]`; contract v0.4.0 copied exactly from the backend's agreed `25149d3`, with mocks checked against the schemas; `/checkout` (address with Maps → delivery → payment timing → review → place order); `/orders` and order detail; the Checkout link replaces "Checkout opens soon"; header Shop and Meal kits links, "Your orders", KI-035b. Decision D-095.
> - **Tests:** Vitest 891 passed. The real-backend order spec is written but waits for WS-3.
> - **Sizes:** storefront 164.6 kB; `/checkout` 182.5 kB, or 197.7 kB when the map form opens.
> - **Reviews:** four independent reviews; confirmed findings fixed; residuals in KI-038.
> - **Report:** `frontend/documentation/quality/PHASE_6_WS4_COMPLETION_REPORT.md`.
> - **Next:** the owner merges after CI. After WS-3 merges, merge `main` into this branch (no rebase) and run the real-backend order test. The owner checks the map with a real key, sets the budgets, and decides on Pay now (A-7).

> **2026-12-16, Phase 6 WS-2 frontend Stage 0 (branch `feature/phase-6-frontend-stage-0`, PR to `main`):** G-2: CI measures first-view JS as plan §7 defines it (Brotli-11, 3 s idle, 360 px; the plan used 1 kB = 1000 bytes; baseline reproduced exactly); stepper loads only when needed; storefront 172.7 → **164.4 kB**. G-3: KI-036 cause found (a basket read during the code confirmation deleted the new signed-in cookie or took the merge result); reads now wait for the sign-in hold; real-backend spec 5×10 passed locally. Four independent reviews, findings fixed or in KI-037. Report: `frontend/documentation/quality/PHASE_6_WS2_COMPLETION_REPORT.md`. **Next:** owner confirms report §6 items and merges; then WS-1/WS-3 as planned.

> **2026-12-16, Phase 6 plan (Architect, for owner review).** Owner decisions on the itinerary recorded (D-091: Q-1 Option B, Q-2 separate live-SMS PR, Q-3 O-14 in Phase 7, Q-4 Google Cloud setup now, Q-5 Architect proposes, Q-6 demo values; plus six additional requirements). Plan `docs/PHASE_6_PLAN.md` with proposed architectural answers A-1…A-7 (D-092, pending owner confirmation: 30-minute pay-now hold, single guarded release, zone decides / pin checked, append-only status history, `expected_total_kes` + 409, unguessable order references). Session prompts `docs/PHASE_6_SESSION_PROMPTS.md` (WS-1…WS-5). Independent design review (general-purpose agent, read-only): 2 High (lazy-expiry lock order; parallel same-key idempotency), 5 Medium, 3 Low; all worked into the plan (Appendix B). Prompts reconciled with the owner's optimized version (capability guide §0.1; clarifications applied: deterministic negative control, new idempotency key after accepted totals, 170 KB hard ceiling vs 165 KB target, Google budget is alert-only, sequential implementation sessions). O-13 baseline measured: **172.7 KB** Brotli-11 for all first-view scripts on `/`, `/shop`, `/meal-kits` = 150.3 KB before the load event + 22.4 KB after it without interaction (gzip-9 198.8 KB; old CI check 169.8 KB). **Owner approved A-1…A-7 with conditions (D-093); implementation proceeds in workstream order, starting with WS-1 (staff MFA) Milestone 1.**

> **2026-12-16, Phase 5 closed (owner).** Merged by the owner on 2026-12-14: PR #8 backend (`0136a3a`), PR #11 frontend (`1eda75e`; PR #9 had landed in the backend branch), PR #10 reviews (`5487b34`). Report: `docs/PHASE_5_COMPLETION_REPORT.md` (carry-forward register §7). Final results: pytest 944, Vitest 801, Playwright 184 / 44 skipped, real-backend 10, budget 169.8 / 170 KB. Real-stack CI on `1eda75e` failed once on a flaky sign-in test (KI-036), green on `5487b34`. **Phase 6 started (owner, 2026-12-16).** Open Phase 5 items Phase 6 depends on are Phase 6 Stage 0 work: staff MFA (D-081), O-13, KI-036; RB-1/RB-2 is the first backend task. **Next:** owner answers Q-1…Q-6 in `docs/PHASE_6_ITINERARY_PROPOSAL.md`; then the Phase 6 plan and session prompts. **Not deployable; no live SMS** (report §7). Claude writes only to feature branches; `main` is read-only for Claude (owner, 2026-12-14).

> **2026-12-10, integration review §16 (frontend, PR #9):** X-1 generated types keep defaulted fields optional (`--default-non-nullable=false`, type test); X-2 mock-store merge = backend `merge_guest_basket` (13 tests, 4 fail on the old merge). Commits `bbdd65f`, `4088215`; both PR comments answered. **Next:** Architect checks the new head.

> **2026-12-09, Stage B round 1 (frontend, PR #9):** backend Stage B merged in (`4b9c99d`, merge, no rebase/force-push; restored backend CHANGELOG heading kept, R-5). R-6 header and Account panel at 200% text; R-7 closed area cleared quietly, never sent; R-8 area sheet one scroll area; R-9 real-backend sign-in fails under CI without `E2E_SMS_LOG`; R-10 real-backend spec 3× locally 20/20 (sign-out helper race fixed); R-11 fake-clock hold test; R-12 SWR keeps the last good entry; R-13 focus, Escape, kit names, counts; SB-3 neutral reason (`09a50ee`). Re-review: SBR-1 Medium (Escape did two things in a real browser) fixed with real-browser tests (`c7007d9`); KI-035 Low recorded. Results: Vitest 785, Playwright 193 passed / 35 skipped, 169.8 / 170 KB. **Next:** Architect Stage B round 2; then Stage B §14 merge order.

> **2026-12-09, Stage B round 1 (backend, PR #8):** R-1 merge caps every combined or moved line at the stock left after the customer's other lines (kits included), keeping the larger quantity only when sold out; R-2/R-3 lifetime tests (every change type; later session saves don't move the expiry); R-1 follow-up from re-review SB-1: "sold out" means no stock at all; if the customer's other lines use all the stock, a combined line is never raised and a guest-only line is not moved (listed as not merged). R-4 `prod.py` refuses sign-up without a delivering SMS backend, and a test pins the production default off (D-077); R-5 docs (`.env.example`, CHANGELOG, contract PATCH example, ordered change log). SEC-4 recorded as **KI-034** (follow-up PR, before live SMS). Backend tests: **940 passed**. Not started: P5-MFA, BE-10, KI-034 (follow-up PR).

> **2026-12-08, Stage A frontend round (PR #9):** `feature/phase-5-backend` (BE-1…BE-4, contract v0.3.3) **merged** into the frontend branch (merge commit, no rebase, no force-push). **FE-1:** the real-backend sign-in test now runs in Real-stack CI with the CI-only simulated SMS under production settings (merge + notice, sign-out → empty guest basket, second sign-in without doubling, later guest item combined into one line); closes KI-032 once CI confirms. **FE-2:** basket changes in every tab wait while a code is confirmed (D-087); real-backend test with a second tab fails without it. **FE-3:** v0.3.3 (real names for unmerged items; no exact stock above the low-stock level, with words and a blocked "+" instead). **FE-4:** approved privacy notice on sign-in (D-080). Independent re-review: no Critical/High/Medium; SAF-1…SAF-7 (Low/Info) fixed with tests. Results: Vitest 779, Playwright 183 passed / 31 skipped, real-backend (production-settings Django, local) 10 passed, first load 169.7 / 170 KB. **Next:** Architect Stage B on both heads; then the merge order in Stage A §5. Before go-live: privacy policy page + ODPC.

> **Phase 5 frontend: quality gate passed for development, decisions open; real-backend release check waits for PR #8** (`frontend/documentation/quality/PHASE_5_FRONTEND_COMPLETION_REPORT.md`, review `PHASE_5_FRONTEND_REVIEW.md`). Sign-in by phone + code with Turnstile (`/sign-in`), Account menu, server basket (Add/stepper, header count + drawer, `/basket`, warnings, merge notice, zone sync, "Checkout opens soon"), stale-while-revalidate catalogue cache (PERF-1). 760 Vitest, 183 Playwright passing; first load 169.7 / 170 KB. Six independent reviews, a specialist round (Archaeologist, Frontend Reviewer, Adversarial Reviewer running the app) and four re-reviews; 1 High fixed (SEC-1 open redirect). **Open:** ARC-3 (sign-in under production settings in CI needs backend FB-6), ARC-8 (FB-7), UX-6 privacy notice (owner), product detail page scope (owner/Architect), F-11 waits for P5-DEL. **Order:** Backend PR #8 merges first; then this branch is brought up to date with `main` and the real-backend checks run again. Production needs `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.

> **2026-12-08, Stage A backend round (PR #8):** owner decisions D-076…D-086 recorded. Must-fix items done: **BE-1** (CI-only simulated SMS under production settings, guarded in `prod.py`; Real-stack smoke now signs in, checks the merge, signs out, signs in again), **BE-2** (guest basket 30 days since last change, D-078), **BE-3 + BE-4** (contract **v0.3.3**: exact stock numbers only at/below low stock, D-079; `items_not_merged` with names), **BE-12** (inactive zone "ignored with a warning"). Not in this PR: P5-MFA + BE-10 (D-081/D-085/D-086) → follow-up PR before Phase 6; BE-5…BE-8 before deployment. **Frontend next:** merge `feature/phase-5-backend` (no rebase), then FE-1 (real-backend sign-in test: `E2E_SMS_LOG` is already set in Real-stack CI), FE-2, FE-3 (v0.3.3 types: `items_not_merged` is now objects; `max_quantity` may be absent), FE-4.

> **Phase 5 backend: quality gate passed for development, decisions open** (`backend/documentation/quality/PHASE_5_BACKEND_COMPLETION_REPORT.md`, review `PHASE_5_BACKEND_REVIEW.md`). Basket API, sign-in code request with Turnstile + atomic limits + daily SMS budget, Africa's Talking backend (not switched on), housekeeping, FB-1…FB-5; contract v0.3.1. 3 independent reviews + re-review: 1 High fixed (hourly purge reset the SMS budget). **Architect/owner to decide:** S-0, S-1 (D-067), guest basket lifetime, production SMS budget, KI-029/030/031. **Owner:** sandbox SMS check on your own computer; merge only after the Architect's verification. **Frontend:** contract v0.3.1, `X-Turnstile-Token`, provisional basket error wording in `src/api/errors.ts`. P5-MFA and P5-DEL not built (not confirmed).

> **Phase 5 (Accounts & basket): plan ready, implementation not started** (`docs/PHASE_5_PLAN.md`). The owner runs separate Backend and Frontend sessions, which follow the plan's itineraries (B-1…B-13, F-1…F-11). The Architect verifies both at the end (§9) and writes `docs/reviews/PHASE_5_INTEGRATION_REVIEW.md`. Decided 2026-12-05: D-064 (combine baskets on sign-in), D-065 (simulated SMS in tests; owner's own sandbox check). **Open for the owner:** confirm P5-MFA (staff MFA) and P5-DEL (account deletion request) for Phase 5.

> **Phase 4 integration gate (2026-12-02): passed for development, pending the owner's merge** (`docs/reviews/PHASE_4_INTEGRATION_REVIEW.md`). Under production settings the storefront was empty (KI-022) and admin returned 500 when saving a product with a photo (KI-026); both fixed in PR #6 with regression tests, and Real-stack CI now checks rendered pages and runs the real-backend browser tests. Owner decisions D-061 (storefront key + own limit) and D-062 (per-zone fast/slots) recorded. 7 independent reviews + Architect E2E (13 flows + negatives) + re-review; no Critical/High open. All CI green on PR #6. **Owner next:** merge PR #6 into `feature/phase-4-catalogue-slice`, then PR #5 into `main`; confirm D-056; give the Phase 5 go-ahead. **Not for deployment:** KI-007, KI-013, KI-014, KI-023, KI-027.

> **Phase 4 frontend: quality gate passed for development** (`frontend/documentation/quality/PHASE_4_FRONTEND_COMPLETION_REPORT.md`, review `PHASE_4_FRONTEND_REVIEW.md`). Header, home, shop, search, meal kits and the delivery-area picker run on the real API (30 s shared server cache). 570 Vitest and 244 Playwright passes; production check 167.7 / 170 KB; six independent reviews and a re-review with no Critical/High left open. The Add buttons say ordering opens soon (basket is Phase 5). **Owner next:** review and merge PR #5; commit the CI visual baselines (KI-016). **Not for deployment:** KI-007, KI-012 to KI-015 and KI-022 stay open.

> **Phase 4 backend: quality gate passed for development** (`backend/documentation/quality/PHASE_4_BACKEND_COMPLETION_REPORT.md`, review `PHASE_4_BACKEND_REVIEW.md`): D-055 implemented; catalogue, inventory, store settings, zones, Django admin, 7 public read endpoints, demo seed; 633 tests, 97% coverage; 6 independent reviews + re-review, no open Critical/High. **Owner to:** review and merge the PR; confirm D-056 (ADR-0014 items 22–34); decide KI-013 (admin static files) and KI-023 (media storage) before deployment; KI-022 remainder with KI-014. Frontend Phase 4 (catalogue screens) can start from CONTRACTS.md F-9..F-20.

> **Phase 3 integration gate: passed for development.** The owner merged PR #2 (2026-11-27 15:13 Nairobi) after the review (`docs/reviews/PHASE_3_INDEPENDENT_REVIEW.md`). **Not approved for deployment:** KI-007 and KI-012 to KI-015 remain open by design.

> **GitHub:** Claude can push feature branches (Claude GitHub App). The owner merges by pull request. `main` is protected by the ruleset "Protect main" (no deletion, no force push, PR required, 0 approvals); it currently requires only *Secret scan (gitleaks)*, so the other seven checks still need adding (KI-020).

> **Phase 4:** go-ahead given by the owner (2026-11-30 brief). KI-011 resolved (D-055 implemented). KI-022 partly mitigated, rest escalated (D-058). KI-013 raised to a deployment blocker.

## Continuity rule

**Every substantial Claude session must read the relevant PROJECT_STATE files before working and update them after verified changes.**

Minimum reading before work: this file, `01_CURRENT_STATE.md`, `03_PENDING_WORK.md`; consult `02_DECISIONS_AND_CHANGES.md` and `04_KNOWN_ISSUES.md` where relevant. Then inspect the actual files: the filesystem is the source of truth, and a discussion in another conversation does not mean the work was done.

## The project

SokoFresh is a Kenyan grocery e-commerce platform connecting customers in Nairobi and its neighbouring counties with fresh produce from named farms and suppliers: storefront, catalogue and search, meal kits, server-side basket, checkout, accounts, orders, delivery and tracking, M-Pesa payments, notifications, and staff administration in Django admin.

Goal: a complete, secure, maintainable, production-ready application.

## Current phase

Phases 1–5 complete for development. Phase 3: PR #1, #2. Phase 4: PR #4, #5, #6. **Phase 5 (accounts and basket): closed 2026-12-16**, merged via PR #8, #11 and #10 (`docs/PHASE_5_COMPLETION_REPORT.md`). **Phase 6 (checkout and orders): started 2026-12-16** (`docs/PHASE_6_ITINERARY_PROPOSAL.md`); Stage 0: staff MFA PR (D-081), O-13, KI-036; then RB-1/RB-2.

## Approved architecture (summary)

- **Frontend:** Next.js 16 (App Router) + React + TypeScript, Tailwind, shadcn/ui, TanStack Query, React Hook Form + Zod, openapi-fetch, MSW; **no Zustand**; Node.js 24 LTS (ADR-0001, 0009, 0011).
- **Backend:** Python 3.13, Django 6.1 (→ 6.2) + DRF, drf-spectacular, django-allauth headless (phone + code), django-tasks-db, 10 Django apps; uv (ADR-0002, 0005, 0010, 0011).
- **Database:** PostgreSQL on Neon; integer KES; DB constraints; stock reserved at order placement (ADR-0003).
- **API:** REST `/api/v1`, generated OpenAPI in `shared/contracts/`, drift-checked; same-origin via Next.js rewrites (ADR-0004, 0011).
- **Staff:** Django admin ("Django admin is king", ADR-0008).
- **Payments:** `PaymentGateway`; **launch = Pochi la Biashara with staff verification** (Pochi has no API); payment timing pay-now / pay-on-delivery / both, switchable by admin; Daraja **sandbox only**; **Pesapal future update** (ADR-0006, 0012).
- **Hosting:** free tiers in development; commercial plans in production, Railway Pro preferred, decided in Phase 8; budget ≈ US$30–55/month + SMS (ADR-0007).
- **Coverage and delivery:** Nairobi County + Kiambu, Kajiado, Machakos. **Fast** within 42 km of the dispatch point (Nairobi + satellite towns: Ruaka, Rongai, Ngong, Mlolongo, Limuru, Thika); **slots** elsewhere. Deliveries by a **delivery partner** whose riders use the rider screens. Stock and prices updated throughout the day.
- **Maps:** Google Maps Platform: Places Autocomplete + confirmed map pin (frontend), Geocoding + Routes in `GeoService` (backend) (ADR-0013).
- **Staff:** 2 admin users at launch, MFA.

Authoritative current architecture: `docs/architecture/SYSTEM_ARCHITECTURE.md`. Roadmap: `docs/IMPLEMENTATION_ROADMAP.md`. Testing: `docs/testing/TESTING_STRATEGY.md`.

## Completed

- Phase 1 structure and documentation (`PHASE_1_COMPLETION_REPORT.md`); design PDF and Figma file in `assets/design-references/`.
- Phase 2: research record (+ addenda), requirements baseline v0.3, frontend analysis (accepted, amended), backend analysis (accepted with amendments), consolidated proposal (approved), ADR-0001 to ADR-0013, approved roadmap and testing strategy.
- Phase 3 backend (merged): Django 6.1.3 with uv, settings split, ten apps, phone-based custom user model before the first migration, role groups, allauth headless phone-code sign-in, RFC 9457 errors, `/api/v1/health`, generated contract with drift check, outbound-HTTP allow list, log redaction; independent backend review (`backend/documentation/quality/BACKEND_REVIEW_REPORT.md`).
- Phase 3 frontend (merged): Next.js 16.4.6 App Router, design tokens from the PDF/Figma, foundation components, typed API client, MSW, security headers, same-origin rewrites; independent frontend review (`frontend/documentation/quality/FRONTEND_REVIEW_REPORT.md`).
- Phase 3 integration review (2026-11-27, PR #2, merged): 6 independent reviewers + re-review; fixes for production CSRF behind the rewrite, admin login attempt limits and MFA start-up gate, extra password routes, settings validation, CI path filters, a real-stack CI job, contract and coverage gaps. Latest results: backend 272 tests, 96% coverage; frontend 360 Vitest + 53 Playwright; real-stack smoke all checks passing; all four workflows green on GitHub.
- ADR-0014 and D-046 confirmed by the owner (2026-11-27, D-052).
- KI-011 decided by the owner (2026-11-27, D-055) and implemented (2026-11-30, D-057).
- **Phase 4 backend (2026-11-30, merged in PR #4):** catalogue (categories, farms/suppliers, products with English/Swahili names, integer KES and was-price, images, meal kits), inventory (stock levels, append-only history with DB trigger, locked set/adjust services), store settings (single row), delivery zones, Django admin with audit log, 7 public read endpoints (search en/sw with typo tolerance), demo seed command; contract v0.2.0 and frontend types regenerated; 633 tests, 97% coverage; independent reviews and re-review done.

- Phase 4 storefront and integration corrections (PR #5, #6, merged 2026-12-04; `docs/reviews/PHASE_4_INTEGRATION_REVIEW.md`).
- **Phase 5 accounts and basket (merged 2026-12-14 via PR #8, #11, #10; closed 2026-12-16):** server basket with merge on sign-in, phone + code sign-in with Turnstile and SMS limits (SMS not live), real-stack sign-in test under production settings; `docs/PHASE_5_COMPLETION_REPORT.md`.

## Outstanding

- **Owner:** review the Phase 6 itinerary (Q-1…Q-6); decide KI-013 and KI-023 (D-058) before Phase 8; set business values in admin (free-delivery threshold, low-stock number, zone fees, dispatch point); add the seven remaining required checks to the "Protect main" ruleset (KI-020); create the Neon development project; KRA PIN and ODPC registration (coming soon); real dispatch point; choose the delivery partner; Google Cloud billing account for Maps; slot times and cut-offs for slot areas. Accountant check of retention: future update.
- Open known issues: see `04_KNOWN_ISSUES.md`; **KI-007 (admin MFA), KI-013 (admin static files), KI-014 (client IP through the rewrite) and KI-023 (media storage) block any deployment**.

## Architectural constraints

- Monorepo; frontend and backend separate applications linked only by `shared/contracts/`.
- Modular monolith; no microservices.
- The browser is untrusted: prices, stock, fees, totals and payment status are decided on the server.
- Reuse → Integrate → Configure → Build only what is missing.
- Security-first; no secrets or real customer data in the repository; no fake code or tests.
- Any new technology needs research, owner approval and an ADR.

## Next action

1. **Owner:** review `docs/PHASE_6_PLAN.md`; confirm A-1…A-7 (§3) and the budget threshold (§7); approve workstreams WS-1…WS-4 (§9); do the Google Cloud setup (plan Appendix A) and report only "keys are set". Then start the approved sessions with `docs/PHASE_6_SESSION_PROMPTS.md`.
2. **Phase 6 Stage 0:** staff MFA PR (D-081 / KI-007); O-13; KI-036 flaky test fix.
3. **First Phase 6 backend task:** RB-1 + RB-2 (before checkout relies on counted quantities).
4. Timed carry-forward items (do not pull earlier): O-14 before go-live; D-082 Phase 7; O-4 Phase 8; D-085, D-086, KI-034/SEC-4, SEC-2, ADV-3 before live SMS; KI-007, KI-014 + PERF-2/ADV-2, KI-013, KI-023, KI-027 before deployment. Register: `docs/PHASE_5_COMPLETION_REPORT.md` §7.
5. Owner housekeeping still open: add the required checks to "Protect main" (KI-020); commit the CI visual baselines (KI-016); privacy policy page + ODPC before go-live (D-080).

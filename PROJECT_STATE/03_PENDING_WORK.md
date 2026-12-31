# 03 Pending Work

_Updated 2026-12-16 (Phase 5 closed; Phase 6 started). `main` = `5487b34`. Phase 6 itinerary: `docs/PHASE_6_ITINERARY_PROPOSAL.md` (owner answers Q-1…Q-6 next)._

## Phase 7 F1 (2026-12-31)
- [ ] Owner: merge the F1 PR (`feature/phase-7-payment-screen`, "Create a merge commit") after CI is green.
- [ ] Frontend, after B1 merges: run the pay journey against the real backend (P-1 is 501 until then).
- [ ] Owner: a contact number or WhatsApp link for "please contact us" (KI-054).
- [ ] Coordinator/owner: decide on hoisting the API client into first load (KI-053; amends D-072).

## Owner decisions and actions
- [x] Go-ahead for Phase 3 (Foundations) (2026-11-26).
- [x] Claude GitHub App installed; branch pushed; CI green (2026-11-27).
- [x] `feature/phase-3-foundations` merged to `main` by the owner (PR #1, 2026-11-27).
- [x] Reviewed the integration report and merged PR #2 (2026-11-27).
- [x] Ruleset "Protect main" created (no deletion, no force push, PR required).
- [ ] Add the seven remaining required checks to "Protect main" (KI-020; review report §7).
- [x] Go-ahead for Phase 4 (2026-11-30 brief).
- [x] Review and merge the Phase 4 backend PR (PR #4).
- [x] Confirm D-056 (confirmed 2026-12-07, D-083).
- [ ] Set business values in admin: free-delivery threshold, low-stock number, zone fees and coverage text (demo values are samples only).
- [x] Local folder updated with `git pull`; bundle deleted (KI-021, 2026-11-27).
- [x] ADR-0014 (items 1–21) and D-046 confirmed by the owner (2026-11-27, D-052).
- [x] KI-011 decided (D-055, 2026-11-27): nullable phone + separate hash column.
- [x] Phase 4, first backend task: D-055 implemented (2026-11-30, D-057).
- [ ] Decide KI-013 (admin static files in production; recommended WhiteNoise) — deployment blocker.
- [ ] Decide KI-023 (media storage: Cloudflare R2 via django-storages; owner account) — deployment blocker.
- [x] KI-022 decided (D-061, 2026-12-02) and implemented (PR #6).
- [ ] Deployment (Phase 8): set `DJANGO_STOREFRONT_SERVER_KEY` = `STOREFRONT_SERVER_KEY` (same random value, ≥32 characters) and an https `DJANGO_MEDIA_URL`; per-visitor edge limit and private `BACKEND_ORIGIN` (KI-027).
- [x] Independent backend review and corrections (2026-11-27, `backend/documentation/quality/BACKEND_REVIEW_REPORT.md`).
- [ ] Create the Neon development project and set `DATABASE_URL` locally (guide §2).
- [ ] KRA PIN and ODPC registration (owner: coming soon).
- [x] Admin users at launch: 2 (2026-11-26).
- [x] Fast vs slots decided: 42 km radius from the dispatch point (2026-11-26).
- [ ] Set the real dispatch point; slot times, cut-offs, capacity and fees per zone (in admin, Phase 6).
- [ ] Google Cloud project + billing account for Google Maps Platform (Phase 6, before the checkout address step; itinerary Q-4).
- [x] Rider arrangement: delivery partner (2026-11-26).
- [ ] Choose the delivery partner.
- [ ] Accountant check of retention periods: **future update** (owner, 2026-11-26).
- [ ] SMS sender ID application (business documents).
- [x] KI-001: folders removed (2026-11-26).
- [ ] Extend `docs/business-requirements/PRODUCT_CATEGORIES.md` with planned products.
- [ ] Later: consider a Buy Goods Till or Pesapal to remove manual payment checks (KI-004).

## Phase 3: Foundations
- [x] git + GitHub repository (owner created `shazzar0137/sokofresh-ecommerce`; local `main` = `origin/main`).
- [x] Frontend scaffold: Next.js 16 + TypeScript + Tailwind + ESLint; KI-003 fixed; shadcn/ui pattern; Vitest/RTL; Playwright + axe; MSW (2026-11-27).
- [x] Design tokens and fonts extracted from the PDF/Figma file (2026-11-27).
- [x] Backend scaffold: uv, Django 6.1.3, 10 apps, **custom user model before first migration**, django-environ settings, pytest (on the branch, 2026-11-26).
- [ ] Neon dev branch (owner account needed; local PostgreSQL used meanwhile).
- [x] drf-spectacular → `shared/contracts/openapi.yaml`; drift check (backend test).
- [x] openapi-typescript generation + drift check; contract points F-1 to F-7 answered, F-8 raised (2026-11-27).
- [x] Backend CI workflow with PostgreSQL service, pip-audit and gitleaks (passed on GitHub 2026-11-27).
- [x] Frontend CI workflow (passed on GitHub 2026-11-27).
- [x] (2026-12-01) Phase 4 frontend: catalogue mapper (generated types → card props; drop bad prices), search box keeps `q` (UX-5), add-to-basket names the product (A11Y-3), visual-regression baselines in CI (KI-016), MSW response validation (QA-15), Bricolage single-weight font (PERF-5).
- [x] Shared phone-number test list `shared/test-fixtures/phone-numbers.json` (used by backend and frontend tests; extended with the mobile-range boundaries, API-4, 2026-11-27).
- [x] Real-stack CI: real Django (production settings) behind `next start` (PR #2).
- [x] Phase 5: frontend parsing of allauth error and 401-flow responses (API-3) before the sign-in screens (2026-12-06, `allauth.ts`).
- [ ] Low review items left open (review report §5): Swagger UI redirect loop through the storefront in dev (ARC-7), empty frontend skeleton folders (CQ-2/ARC-11), completion reports at the repository root, HSTS policy alignment between frontend and Django (CQ-1, decide in Phase 8), Dependabot (QA-9), PostgreSQL version target (QA-10).
- [x] Verify Django 6 support of the ADR-0010 packages installed so far (tests pass on 6.1.3; see KI-010). Remaining packages checked when installed (Phase 4+).
- [ ] Maps keys handled as environment configuration (no real key in the repo); `GeoService` and `AddressPicker` built in Phase 6.

## Phase 4: Catalogue slice
- [x] Backend: D-055; catalogue, inventory, store settings, zones; admin + audit log; 7 public read endpoints; contract v0.2.0; demo seed; Schemathesis; 6 reviews + re-review (2026-11-30, branch).
- [x] Frontend: header, home, shop, search, meal kits, zone list picker against the real API (CONTRACTS.md F-9..F-20); cache server fetches 30 s; acceptance at 360/768/1280 px, axe clean (2026-12-01, PR #5; `frontend/documentation/quality/PHASE_4_FRONTEND_COMPLETION_REPORT.md`).
- [ ] **Owner:** commit the CI visual baselines from the `visual-baselines-ci` artifact (KI-016).
- [x] (2026-12-05, Phase 5 branch) Backend: answer FB-1 to FB-5 (CONTRACTS.md): price minimums in the contract, store-level demo flag, seed announcement duplicate, suggestion ranking, kit-name language.
- [ ] Frontend follow-ups (Low, reviews): header links to Shop / Meal kits and account entry (UX-7, D-13); product detail page (FE-07); image load failure fallback; WebKit project.
- [ ] Backend later: `/sources/{slug}` farm profile (priority S).
- [x] Phase 4 integration and quality gate (2026-12-02): `docs/reviews/PHASE_4_INTEGRATION_REVIEW.md`; corrections in PR #6.
- [x] Owner merged PR #6 and PR #5 (2026-12-04); `main` = `583a62f`, CI green.
- [x] **Phase 5 (Accounts & basket):** merged 2026-12-14 (PR #8, #11, #10), closed 2026-12-16 (`docs/PHASE_5_COMPLETION_REPORT.md`).
- [x] **Backend Phase 5** (B-1…B-12) on `feature/phase-5-backend`: PR open, **not merged** (`backend/documentation/quality/PHASE_5_BACKEND_COMPLETION_REPORT.md`).
- [x] **Owner (2026-12-07):** S-0, S-1, guest lifetime, KI-029/030/031 decided (D-076…D-086). Still open: production `SMS_DAILY_BUDGET` (Phase 8), JS budget (Phase 6 Stage 0, O-13).
- [x] Stage A backend must-fix items BE-1, BE-2, BE-3, BE-4, BE-12 (PR #8, 2026-12-08).
- [x] **Staff MFA PR (D-081 / KI-007), Phase 6 Stage 0 (WS-1):** built 2026-12-16 on `feature/phase-6-staff-mfa` (emailed codes, D-096, ADR-0015); PR open for the owner's merge. BE-10 (D-085, D-086) stays in the separate live-SMS hardening PR.
- [ ] Backend before deployment: BE-5 ("has basket" hint cookie, with KI-014), BE-6 (BSEC-4), BE-7 (Turnstile hostname/action), BE-8 (`client_ip()` /64, with KI-014).
- [x] **Frontend X-1, X-2** (2026-12-10, review §16): `bbdd65f`, `4088215`; PR comments answered. Architect check of the new head next.
- [x] **Frontend Stage B round 1** (2026-12-09): backend Stage B merged in (`4b9c99d`, merge); R-5 CHANGELOG heading kept; R-6…R-13 and SB-3 fixed with tests (`09a50ee`); independent re-review SBR-1 (Medium) fixed (`c7007d9`), Lows fixed or KI-035. Pushed; Architect Stage B round 2 next.
- [x] **Frontend Stage A** (2026-12-08): backend branch merged into `feature/phase-5-frontend` (merge, no rebase); FE-1 (sign-in test in Real-stack CI), FE-2 (sign-in hold in all tabs), FE-3 (v0.3.3), FE-4 (privacy notice) done and independently re-reviewed (SAF-1…SAF-7 fixed). Pushed; Architect Stage B next.
- [ ] Before go-live: privacy policy page (set `NEXT_PUBLIC_PRIVACY_POLICY_URL`) and ODPC registration (D-080).
- [ ] **Owner:** run the Africa's Talking sandbox check on your own computer (`backend/documentation/integrations/AFRICAS_TALKING.md`).
- [x] **Frontend Phase 5** (F-1…F-10) on `feature/phase-5-frontend` (2026-12-06): PR open, **not merged** (`frontend/documentation/quality/PHASE_5_FRONTEND_COMPLETION_REPORT.md`). After PR #8 merges: bring the branch up to date with `main` and rerun the real-backend checks.
- [x] Backend: FB-6 (BE-1) and FB-8 (BE-4) answered on PR #8; FB-7 is BE-5 (before deployment, with KI-014).
- [x] Owner (2026-12-07): privacy notice D-080 (built, FE-4); product detail page Phase 6 (D-084); P5-DEL Phase 7 (D-082).
- [ ] Frontend Low items from the Phase 5 review: PERF-4 (repeated code in later chunks), QA-13 remainder (50-line limit not filled for real), SEC-4 (case variants of `/sign-in`), KI-028 (no write hold in other tabs during sign-in), KI-033 (second tab's header count; cause open).
- [x] Frontend release gate: done on `bfc4e5c` (review §17–18); merged via PR #11.
- [x] (done, see above) **Frontend:** build F-1…F-10 against contract v0.3.1; send `X-Turnstile-Token`; review the provisional basket error wording in `src/api/errors.ts`; use `store-settings.has_demo_data` (FB-2).
- [ ] Phase 8: schedule `purge_unverified_accounts` and `purge_guest_baskets` daily (host cron), next to `purge_expired_cache` hourly; schedule `clearsessions`. **Deployment requirement (D-098):** schedule `expire_unpaid_orders` every minute; lazy expiry (KI-043) is the safety net, not the only path.
- [ ] Backend Low items from the Phase 5 reviews (completion report §Outstanding): BSEC-4 permission re-grants, pytest-randomly not installed, global network guard for tests, basket smoke checks through the rewrite.
- [x] **Owner:** P5-MFA and P5-DEL decided (D-081: own PR, Phase 6 Stage 0; D-082: Phase 7).
- [ ] Integration-review Low items left open (report §7): BSEC-2/3/4/8/9, INT-6, API-5..8, PERF-4..8. **Done by the Phase 5 frontend:** A11Y-3, A11Y-4/API-9, INT-3, INT-5, INT-7, QA-5/11/12, PERF-1; API-4 partly (new basket and allauth mocks follow the backend and are validated against the contract; older catalogue mock differences not re-checked). INT-8/FSEC-3: only the title "error wording" is recorded; basket and sign-in wording was reviewed (UX-10), the original detail could not be found.

## Phase 5 carry-forward (register: `docs/PHASE_5_COMPLETION_REPORT.md` §7; keep each at its own timing)
- [x] **Phase 6, first backend task (done 2026-12-17, WS-3 M1, `feature/phase-6-backend`):** RB-1 (moved kit with a sold-out part can take the customer's stock) + RB-2 (stock + 1 test).
- [x] **WS-3 M2: contract v0.4.0** agreed 2026-12-17 (Architect + owner, CD-1…CD-9).
- [x] **WS-3 M3** (2026-12-17): models, GeoService, addresses, quote, slots, slot admin; two reviews, findings fixed.
- [x] **WS-3 M4** reservation, release, expiry, payment-window rule, shelf counts (2026-12-18); review fixed.
- [x] **KI-042** resolved by D-097 (count before packing; all open orders held until delivered, cancelled or expired).
- [x] **WS-3 M5** place order (2026-12-18).
- [x] **WS-3 M6** race-for-last-item test + deterministic negative control (2026-12-18; 20/20 runs).
- [x] **WS-3 M7** order reads and staff admin (2026-12-18).
- [x] **WS-3 M8** (2026-12-18): HTTP race in Real-stack CI, four reviews, fixes, completion report (`backend/documentation/quality/PHASE_6_WS3_BACKEND_REPORT.md`).
- [ ] **Security maintenance (KI-047, D-100):** when Pillow releases a fix for CVE-2026-137940, upgrade Pillow and remove the `--ignore-vuln` flag in `.github/workflows/backend-ci.yml`; review by **2027-01-15** at the latest.
- [x] **Owner (2026-12-18, D-098):** KI-043 lazy expiry, KI-044 open-order cap (5), KI-045 address admin removed, KI-041 address audit — built in PR #17. **Still open: owner merges PR #17.**
- [x] **Architect (D-099):** contract v0.4.1 built in PR #17 (501s removed; quote 400 `basket_empty` and 422 `address_outside_zone`; C-7 409 `too_many_open_orders`). Re-measure the JS budget after PR #16 and PR #17 are in main (still open).
- [x] CD-10 accepted and built (KI-040); address audit built (KI-041).
- [ ] Restrict the production Maps key to Geocoding + Routes and the server IPs (deploy, Phase 8).
- [x] **Frontend (WS-4), D-099:** done on `feature/phase-6-frontend` (2026-12-23, D-101): types regenerated from v0.4.1 (no diff from main's file), `too_many_open_orders` shown with a link to the order list, `address_outside_zone` on the quote step handled like placement; v0.4.1 acknowledged. Closes when PR #18 merges.
- [x] Re-measure the first-view JS budget after PR #16 and PR #17 are both in main: storefront **164.6 kB** Brotli-11 (ceiling 170, target 165), measured on the WS-4 branch with main merged (2026-12-23).
- [ ] Frontend (WS-4): review placeholder wording for the v0.4.0 error codes in `frontend/src/api/errors.ts` (server codes now derived from `USER_MESSAGES` minus client codes, to stay under the JS budget).
- [ ] WS-2: first-view JS is 169.9 KB of 170 KB on `feature/phase-6-backend` (was just under on `main`); little room left.
- [ ] **Phase 6 Stage 0:** staff MFA PR (D-081 / KI-007). **WS-2 done on its branch (2026-12-16, D-094), PR to `main` waiting for the owner:** O-13 Option B measured as agreed, storefront 164.4 kB (ceiling 170); KI-036 fixed. Owner to confirm the measured basket state and the touch first-tap trade-off (WS-2 report §6).
- [ ] **Before go-live:** O-14 (quantities in the not-merged notice; additive contract change).
- [ ] **Phase 7:** D-082 account deletion request.
- [ ] **Phase 8:** O-4 production SMS budget.
- [ ] **Before live SMS (own "live-SMS hardening" PR):** D-085, D-086, KI-034 / SEC-4, SEC-2, ADV-3.
- [ ] **Before deployment:** KI-039 (email provider for staff codes), KI-014 + PERF-2 / ADV-2, KI-013, KI-023, KI-027.

## Phase 7: Payments, riders, messages, account deletion (approved 2026-12-25, D-103)
Contents of each PR: `docs/PHASE_7_PLAN.md` §9.
- [x] P0 plan, prompts and corrected records.
- [x] K1 payment contract v0.5.0 (with O-14): **AGREED at `e9a79a0`** (D-105, 2026-12-30), PR #24 (`feature/phase-7-contract-payments`); closes when the owner merges it.
- [x] F0 page sizes (D-102) with KI-049: built on `feature/phase-7-page-sizes` (2026-12-25, D-106); every page ≤ 170 kB and held by CI; closes when its PR merges. Follow-up: KI-052 (thin headroom).
- [ ] B1 payments and staff checking.
- [ ] F1 payment screen.
- [ ] B2 messages, jobs and daily reconciliation.
- [ ] K2 rider and deletion contract v0.6.0.
- [ ] B3 riders.
- [ ] B4 account deletion.
- [ ] F2 rider and account pages.
- [ ] B5 Daraja sandbox.
- [ ] QA report, integration review, completion report.
- [x] **Owner:** how staff check a Pochi payment, including **OW-1**: decided 2026-12-30 (**D-107**): code, exact amount and sender's name (contact the customer first if the name differs); Pochi number for online orders only; before a refund, confirm the payer's number with the customer and check its M-Pesa name. B1 writes this into the staff guide.
- [ ] **Owner:** add the 24 December acceptance report.

## Phase 6: Checkout & orders (started 2026-12-16, closed 2026-12-25)
- [x] Final integration review (2026-12-23): exit requirements pass; `docs/PHASE_6_COMPLETION_REPORT.md`.
- [x] **Owner:** PR #20 merged (2026-12-23).
- [ ] **Owner, before go-live:** a standard, restricted Google key with billing. The map was confirmed locally with a demo key (2026-12-25).
- [x] (D-102, Option C, 2026-12-25) **Owner:** decide the temporary size exceptions for `/checkout` and `/sign-in` (review §2.6), and whether the map opens on a tap.
- [x] Size-reduction PR: now Phase 7 F0 (built, see above).
- [ ] Pillow CVE (KI-047): review by 2027-01-15.
- [ ] Phase 8: schedule `expire_unpaid_orders`; check KI-050 on the real host.
- [x] **Owner:** itinerary reviewed, Q-1…Q-6 answered (D-091, 2026-12-16).
- [x] Architect: `docs/PHASE_6_PLAN.md` and `docs/PHASE_6_SESSION_PROMPTS.md` written (2026-12-16); O-13 baseline measured (172.7 KB Brotli-11).
- [x] **Owner:** A-1…A-7 approved with conditions (D-093, 2026-12-16); implementation may proceed.
- [x] WS-2 frontend Stage 0: merged (PR #16, 2026-12-17).
- [x] **WS-4 frontend** (`feature/phase-6-frontend`, PR to `main`): built and reviewed (D-095). Still to do:
  - [x] After WS-3 merges: `main` merged (no rebase, 2026-12-23), types regenerated, real-backend order test passed against production-settings Django (11 of 11 in the real-backend spec).
  - [x] Owner: PR #18 merged (`main` = `fba4d1e`, 2026-12-23).
  - Owner: set budgets for `/checkout`, `/orders`, `/basket`, `/sign-in`; check the map with a real key; decide Pay now (KI-038).
- [x] (all merged by 2026-12-23) WS-1 staff MFA · WS-2 frontend Stage 0 (budget + KI-036) · WS-3 backend checkout and orders (RB-1/RB-2 first; race test = exit criterion) · WS-4 frontend product page and checkout (after contract v0.4.0) · WS-5 Architect contract review + Stage 4 integration review.
- [ ] Owner (Q-4, start now): Google Cloud project, billing, budget alert, browser and server development keys (plan Appendix A).

## Later phases
See `docs/IMPLEMENTATION_ROADMAP.md` (Phases 4–10): catalogue slice; accounts and basket; checkout and orders; Pochi manual payments + payment-timing switch + rider + notifications (Daraja sandbox adapter for development); hardening and staging (choose production host); go-live; future updates (Pesapal, WhatsApp, Swahili UI, live tracking).

## Security
- [x] Admin login attempt limits (per IP and per account), PR #2 (BSEC-1).
- [x] Staff MFA (KI-007, D-031, D-081): WS-1 PR; `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` removed. Owner, before deployment: Resend (SMTP) account and sending domain (KI-039), then `staff_mfa enrol` for each staff member.
- [x] Phase 5 branch: Turnstile on code requests + atomic daily SMS budget (KI-012). Before live SMS also settle KI-029, KI-030 and the owner's sandbox check.
- [x] Coverage report in CI with an 85% minimum, branch and subprocess coverage (PR #2).
- [x] Phase 4: Schemathesis with the first real endpoints (2026-11-30). time-machine in Phase 5–6.
- [x] Phase 5 branch: anonymous/user/basket/code-request throttles on the atomic counter (KI-024).
- [ ] Phase 8: separate migration-owner and runtime database roles (KI-025); response compression at the edge.
- [ ] Phase 8: schedule `manage.py purge_expired_cache` (host cron); proxy must overwrite `X-Forwarded-Proto`; origin not directly reachable.
- [ ] Threat model and data classification (Phase 3/4).
- [ ] CSP: interim static policy in place (KI-015); decide SRI or route nonces before the first sign-in/checkout screen.
- [ ] **KI-014** proxy/client-IP design and test (Backend + Phase 8) **before any deployment**.
- [ ] Before launch: `__Host-` cookie names (KI-017); CSP reporting; brotli at the edge (PERF-6); WebKit + manual accessibility checks (KI-016).
- [ ] Pochi verification procedure for staff (what to check on the M-Pesa statement) before Phase 7.

# Phase 5 Completion Report: Accounts and Basket

_Written 2026-12-16 by the Project Architect. Status: **Phase 5 closed; Phase 6 started** (owner, 2026-12-16). Open items Phase 6 depends on are in `docs/PHASE_6_ITINERARY_PROPOSAL.md`. This report summarises the phase. It does not replace the historical reviews, which stay unchanged as evidence:_

- _`docs/reviews/PHASE_5_STAGE_A_COORDINATION.md`: Stage A audit, owner decisions, remediation register._
- _`docs/reviews/PHASE_5_INTEGRATION_REVIEW.md`: Stage B release gate, §1–19._
- _`backend/documentation/quality/PHASE_5_BACKEND_COMPLETION_REPORT.md` and `PHASE_5_BACKEND_REVIEW.md`._
- _`frontend/documentation/quality/PHASE_5_FRONTEND_COMPLETION_REPORT.md` and `PHASE_5_FRONTEND_REVIEW.md`._

## 1. What Phase 5 set out to do

The roadmap exit criteria were: **"Basket survives sign-in; throttles tested"** (`docs/IMPLEMENTATION_ROADMAP.md`). The plan was `docs/PHASE_5_PLAN.md` (backend B-1…B-13, frontend F-1…F-11). Checkout, addresses, orders and payments were out of scope.

## 2. Merge record (verified on GitHub, 2026-12-16)

| PR | Content | Merged | Result on `main` |
|---|---|---|---|
| #8 | Phase 5 backend, head `b730a88` | 2026-12-14 11:37 UTC | `0136a3a` |
| #9 | Phase 5 frontend | 2026-12-14 11:39 UTC, **into `feature/phase-5-backend`**, not `main` (base not switched) | none on its own |
| #11 | The same reviewed frontend head `bfc4e5c`, no new code (correction for #9) | 2026-12-14 12:08 UTC | `1eda75e` |
| #10 | Stage A and Stage B review documents | 2026-12-14 12:08 UTC | **`5487b34`** (current `main`) |

## 3. What was delivered

**Backend (Django):**
- Guest and customer baskets (5 endpoints), with prices and stock from the catalogue, kits counted by their parts, and a limit of 99 per line and 50 lines.
- Basket warnings and delivery-fee progress.
- Baskets combined on sign-in (D-064), capped at stock (R-1).
- Guest basket lasts 30 days from the last change (D-078).
- Exact stock shown only at or below the low-stock number (D-079).
- Sign-in code request guarded by Turnstile, atomic per-IP and per-number limits, and a daily SMS budget.
- Africa's Talking SMS backend, built but **not switched on**.
- Account creation on first code (D-077), **off in production until live SMS**.
- Housekeeping commands. Contract v0.3.3.
- Django 6.1.4 security release.

**Frontend (Next.js):**
- Phone + code sign-in with Turnstile and an approved privacy notice (D-080).
- Account menu.
- Server basket: Add buttons and steppers, header count and drawer, `/basket` page, warnings, merge notice, delivery-area sync, and a "Checkout opens soon" notice.
- Sign-in hold across tabs (D-087).
- Catalogue cache that serves the last good copy while it refreshes (D-073).

**Integration:**
- Real-stack CI signs in, combines baskets, signs out and signs in again against Django with **production settings**, using a CI-only simulated SMS (KI-032 resolved).

## 4. Quality gate evidence

| Gate step | Evidence |
|---|---|
| Implementation against requirements | Plan items delivered, except those moved by the owner (§6). Exit criteria met: the basket survives sign-in (real-stack test); throttles were tested at exact limits and under parallel load (review §5, item 16) |
| Automated tests (final heads, fresh CI runs) | Backend pytest **944 passed**. Vitest **801 passed**. Playwright **184 passed** / 44 skipped (opt-in). Real-stack real-backend **10 passed**. Production budget check **169.8 / 170 KB**. pip-audit, npm audit and gitleaks clean |
| Boundaries and failure cases | Merge: 8 cases plus the full-basket case. Limits at their exact boundaries. Contract drift checks. Production-settings refusals |
| Security review | Stage A and B security reviews. 1 High fixed during the phase (open redirect, SEC-1); 1 High fixed earlier (hourly purge reset the SMS budget). No Critical or High open at closure |
| Independent review | Stage B: 8 specialist reviews plus counter-checks (rb, rf, r18), and the owner's own independent review (X-1, X-2, Y-1…Y-3). All open review threads answered |
| Fix and re-test | R-1…R-13, X-1, X-2, Y-2, Y-3, Y-4, Z-1 fixed and re-tested on fresh CI |
| Documentation | The reviews above; CHANGELOG; CONTRACTS.md; PROJECT_STATE reconciled in this report's PR |
| Git and GitHub | All four PRs merged by the owner with merge commits; no force-push |

**CI on `main` after the merges:**
- `0136a3a`: Backend CI, Secret scan and Real-stack CI all green.
- `1eda75e`: Frontend CI and Secret scan green. **Real-stack CI red**: one real-backend sign-in test was flaky. It failed once and passed on retry; Playwright counts a flaky test as a failure.
- `5487b34`: Real-stack CI and Secret scan green.

The flaky test is recorded as **KI-036** (§7) and is not hidden.

## 5. Final decision

- **Phase 5: PASS for development** (review §18).
- **Not approved for deployment, and not approved for live SMS.** The restrictions in §7 apply.

## 6. Scope moved by the owner

| Item | Moved to | Decision |
|---|---|---|
| Staff MFA (P5-MFA) | Separate small PR, **Phase 6 Stage 0** | D-081, D-090 |
| Account deletion request (P5-DEL, F-11) | Phase 7 | D-082 |
| Product detail page | Phase 6 | D-084 |
| SMS reserve, fixed minimum wait (BE-10) | **Before live SMS** (re-timed by the owner on 2026-12-16; see D-090) | D-085, D-086 |

## 7. Carry-forward register: what must happen, and when

Each item stays at its real dependency point. None is pulled into a phase just because it is outstanding.

| When | Items | Why then |
|---|---|---|
| **Phase 6, first backend task** (before checkout relies on counted quantities) | **RB-1**: a kit with one sold-out part moves across at full quantity and can later take the customer's own stock. **RB-2**: test for a moved guest line at exactly stock + 1, done together with RB-1 | Checkout will trust counted quantities |
| **Phase 6 Stage 0** (first Phase 6 work) | **D-081 / KI-007**: staff MFA. **O-13**: owner decision on the 170 KB JavaScript budget (size, compression, how it is measured). **KI-036**: flaky real-backend sign-in test | Phase 6 adds staff order handling and more client code; CI must be trustworthy |
| **Before go-live** | **O-14**: the not-merged basket notice gives quantities ("3 × Tomatoes"). Additive contract change | Customer clarity; no data risk |
| **Phase 7** | **D-082**: account deletion request | Needs orders to exist (what to keep, what to clear) |
| **Phase 8** | **O-4**: production SMS budget | Needs real traffic and pricing |
| **Before live SMS** | **D-085** (SMS reserve for verified accounts), **D-086** (fixed minimum response time), **KI-034 / SEC-4** (one person can exhaust another's code allowance), **SEC-2** (provider-refused numbers answer differently), **ADV-3** (full phone numbers in rate-limit keys) | Harmless while SMS is off |
| **Before deployment** | **KI-007** (staff MFA), **KI-014 + PERF-2 / ADV-2** (visitor IP through the rewrite; shared limits become site-wide), **KI-013** (admin static files), **KI-023** (media storage), **KI-027** (storefront limit bucket, private backend hop) | Only matter on a public host |

**New at closure:**
- **KI-036** (Low): the flaky real-backend sign-in test. In Phase 6 Stage 0.

**Other open items:**
- Low items from the reviews stay where they are recorded: `PROJECT_STATE/03_PENDING_WORK.md` and `04_KNOWN_ISSUES.md`.

## 8. Lessons recorded

- **Check every open review thread before a decision.** Two rounds missed bot comments (X-1, X-2, then Y-1…Y-3).
- **Before merging, set each PR's base branch to `main`.** PR #9 landed in the backend branch and needed PR #11.
- **A dependency-audit check can fail on an unchanged branch** when a security release appears (Django 6.1.4). Updating the branch from `main` fixes it.
- **The Architect writes only to feature branches.** `main` is read-only for Claude; the owner merges (owner instruction, 2026-12-14).

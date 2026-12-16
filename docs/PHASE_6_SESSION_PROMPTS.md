# Phase 6 Session Prompts

_Written 2026-12-16 by the Project Architect for `docs/PHASE_6_PLAN.md`. **Use only after the owner approves the plan and the workstream.** Paste the shared rules (§0) and then one workstream prompt into a new Claude session attached to the SokoFresh project._

---

## §0. Shared Phase 6 execution rules (paste first in every session)

```
SOKOFRESH — SHARED PHASE 6 EXECUTION RULES

You are working on SokoFresh, Phase 6 (Checkout and Orders). The approved plan is
docs/PHASE_6_PLAN.md. Its decisions are final unless the owner changes them.

Before work:
1. Read PROJECT_STATE/00_HANDOVER.md, 01_CURRENT_STATE.md, 03_PENDING_WORK.md;
   consult 02_DECISIONS_AND_CHANGES.md and 04_KNOWN_ISSUES.md.
2. Read docs/PHASE_6_PLAN.md (whole) and the sections named in your workstream.
3. Inspect the real code. The filesystem is the source of truth; a discussion in
   another chat does not mean something was done.

Git and GitHub:
- Work only on your workstream branch, created from the latest origin/main. The PR
  base must be main (check it before asking the owner to merge).
- Never push to main, never force-push, never rebase a pushed branch, never merge a PR.
  The owner merges with "Create a merge commit".
- Commit in small steps with clear messages. Never commit secrets, keys, real phone
  numbers or real customer data.

Scope:
- Do not reopen Phase 5 or repeat its reviews.
- Do not build Phase 7 work: payment collection or verification (Pochi, Daraja),
  rider screens, notifications, account deletion. Do not build live-SMS hardening
  (D-085, D-086, KI-034, SEC-2, ADV-3) or Phase 8 deployment items.
- Reuse -> Integrate -> Configure -> Build only what is missing. Before adding any
  package: check maintenance, licence, security, Django 6 / Next 16 support; explain
  it to the owner and wait for approval.

Contract:
- shared/contracts/openapi.yaml (generated) and shared/documentation/CONTRACTS.md
  are the agreement. Backend never changes an agreed contract silently. Frontend
  never assumes an endpoint exists before it is in the agreed contract.

Security:
- The server decides prices, stock, fees, totals, statuses and limits.
- Every customer query is scoped to the signed-in customer (no IDOR).
- No real Google, SMS or payment calls in CI. Production settings refuse fakes.

Quality gate (mandatory before you call anything done):
1. Implement against the plan.
2. Automated tests, including boundaries, invalid input and failure cases.
3. Run them; report real numbers. Never report a test you did not run.
4. Security review of your change.
5. Independent review by specialist subagents that did not write the code
   (if a subagent type is unavailable, say so and do an equivalent manual review).
6. Fix confirmed findings; re-test.
7. Update PROJECT_STATE (verified vs planned) and your completion report.
8. Review the git diff, push the branch, confirm CI on the exact head, then hand to
   the owner with the PR link and merge steps.

Communication: the owner is learning full-stack development. Give short progress
bullets, explain important decisions plainly, give click-by-click steps for anything
the owner must do, and never print one-time codes or full phone numbers.
```

---

## WS-1. Backend: staff MFA (Stage 0, G-1)

```
WORKSTREAM WS-1 — STAFF MFA (Phase 6 Stage 0, G-1)
Branch: feature/phase-6-staff-mfa (from origin/main). PR to main.
Plan sections: §2, §4 (G-1). Issues: KI-007, D-081, D-031.

Goal: Django admin password sign-in requires a second factor for every staff user.

Steps:
1. Audit how admin sign-in works today: the admin login attempt limits (PR #2), the
   MFA start-up gate (DJANGO_ACCEPT_ADMIN_WITHOUT_MFA), HEADLESS_ONLY, allauth config.
2. Research and compare at least: allauth MFA (needs HTML views that HEADLESS_ONLY
   disables) and django-otp's admin integration. Cover maintenance, Django 6.1
   support, licence, TOTP plus recovery codes, how a lost phone is handled, and the
   effect on the headless customer sign-in. Recommend one, explain it plainly, and
   WAIT for the owner's approval before installing anything.
3. Build: TOTP plus one-time recovery codes; enrolment for each staff user; admin
   unusable until enrolled; a documented way for a superuser to reset another staff
   member's factor; rate limits on code attempts. Then remove the
   DJANGO_ACCEPT_ADMIN_WITHOUT_MFA escape hatch and its start-up gate exception.
4. Tests: sign-in with a correct, wrong, reused and expired code; recovery code used
   once only; lock-out; non-enrolled staff blocked; customer phone sign-in unaffected;
   production settings start without the escape hatch.
5. Update backend/documentation/admin/ADMIN_GUIDE.md (enrol, sign in, recovery) with
   steps the owner can follow; update KI-007 when verified.
Out of scope: live-SMS hardening (separate PR, before live SMS).
```

---

## WS-2. Frontend: budget measurement and KI-036 (Stage 0, G-2 and G-3)

```
WORKSTREAM WS-2 — FRONTEND STAGE 0 (G-2 budget, G-3 KI-036)
Branch: feature/phase-6-frontend-stage-0 (from origin/main). PR to main.
Plan sections: §4, §7. Issues: O-13 (Option B), KI-036, KI-033.

G-2 JavaScript budget:
1. Reproduce the Architect's baseline using the plan §7 definition: every same-origin
   script downloaded with no interaction until the network is idle for 3 s, 360 px,
   Brotli quality 11, prefetches excluded. Expected about 172.7 KB on /, /shop,
   /meal-kits (150.3 KB before the load event + 22.4 KB after it).
2. Change frontend/scripts/check-production-build.mjs (or add a CI step) so CI
   measures exactly this, per route, and fails above the threshold. Keep the old
   number printed for comparison during this phase.
3. Bring /, /shop and /meal-kits to at most 165 KB (Brotli-11, all first-view
   scripts). Deferring to "idle" does NOT count (it still downloads without
   interaction). Load parts only on interaction (drawer contents, account panel,
   message area) and/or remove code (e.g. tailwind-merge ~9 KB), without breaking the
   header count, drawer or sign-in hold.
4. If 170 KB cannot be met without harming the experience, stop and report numbers
   to the owner. Never raise the limit yourself.

G-3 KI-036 (flaky real-backend sign-in test, header count 0 instead of 2):
1. Find the cause (likely related to KI-033: header count not refreshed after
   sign-in). Do not just add retries or longer waits.
2. Fix it and add a test that fails on the old code if possible.
3. Run the real-backend spec 5 times in a row locally and confirm on CI.

Tests: all existing suites; a11y and responsive checks unchanged; real-backend spec.
```

---

## WS-3. Backend: checkout and orders (Stages 1–2)

```
WORKSTREAM WS-3 — BACKEND CHECKOUT AND ORDERS (Phase 6 Stages 1–2)
Branch: feature/phase-6-backend (from origin/main). PR to main.
Plan sections: §3 (A-1…A-7), §5, §6, §11. Read all of them before coding.

Order of work (do not reorder):
1. RB-1 + RB-2 FIRST, before any checkout code (plan §5.1 item 1;
   docs/reviews/PHASE_5_INTEGRATION_REVIEW.md RB-1/RB-2). Tests that fail on the old code.
2. Contract v0.4.0 draft (plan §6): schemas and examples in the generated OpenAPI and
   CONTRACTS.md, stubs allowed. Tell the owner it is ready for the Architect's review.
   Do not finalise checkout endpoints until the Architect has reviewed it.
3. Models and migrations (plan §5.1 item 3), including StockMovement.reservation, the
   order_expired reason, the release-uniqueness constraint, and the append-only
   trigger for OrderStatusEvent.
4. GeoService with GoogleGeoService and FakeGeoService (plan §5.1 item 4; A-4).
   Outbound allow list; key from DJANGO_GOOGLE_MAPS_SERVER_KEY; production refuses the
   fake; CI uses only the fake. Optional manual check with the owner's development key
   on your own machine, never in CI.
5. Addresses API (owner-scoped), delivery quote, slots (admin managed, demo seed only
   in development, Q-6).
6. Reservation, release and expiry exactly as plan §5.2: one lock order on every path
   (basket row -> order -> stock rows by product id -> slot); availability only from
   locked rows, never shrink a line; lazy expiry BEFORE the placement transaction, one
   short transaction per overdue order with skip_locked; release/consume only through
   transition() (consumed_at on delivery; no delivered -> cancelled); conditional
   released_at update plus partial unique release movement; expire_unpaid_orders
   command; payment-hold setting (default 30 min, 10–120); clock read after the lock;
   staff stock form takes the physical count; Phase 7 payment-submission rule as a
   guarded service hook (no payment code). See plan Appendix B.
7. Place-order endpoint (plan §5.3): basket row lock, then (customer, key) lookup,
   then stock; 201 first success, 200 replay, 422 key reused with a different request;
   IntegrityError backstop never a 500; expected_total_kes; 409/422/400 codes with the
   stated precedence; no Google call inside the transaction; basket cleared only on
   success.
8. Race-for-last-item test (exit criterion, plan §5.3): PostgreSQL,
   django_db(transaction=True), one connection per thread closed at the end,
   enforce_csrf_checks=True, barrier, test-only delay after the stock lock, a pg_locks
   check, >=10 customers, exactly one winner, stock 0, one movement, history chain adds
   up, repeated 20 times; a negative control (lock patched out) that must fail; plus
   kit/loose, last slot place, parallel same-key variants.
9. Order status history and transition service (plan §5.4); customer order reads;
   admin with actions only (plan §5.5).
10. Real-stack smoke: place an order and parallel last-item orders through next start
    under production settings with the fake GeoService.
Do not build payments, riders, notifications or account deletion.
```

---

## WS-4. Frontend: product page, checkout, confirmation, tracking (Stage 3)

```
WORKSTREAM WS-4 — FRONTEND PRODUCT PAGE AND CHECKOUT (Phase 6 Stage 3)
Branch: feature/phase-6-frontend (from origin/main after WS-2 has merged). PR to main.
Plan sections: §6, §7, §8, §10.

Order of work:
1. Product detail page first (D-084): existing products/{slug} endpoint, D-079 stock
   wording, within the §7 budget measured the new way.
2. Checkout ONLY after contract v0.4.0 is agreed (recorded in CONTRACTS.md). Generate
   types from it; mocks validated against it. If something you need is missing,
   raise it in CONTRACTS.md; do not invent fields.
3. AddressPicker and MapView are the only Google-aware components
   (@vis.gl/react-google-maps per ADR-0013; check its current version and support
   before installing and ask the owner). Places Autocomplete restricted to Kenya with
   session tokens; draggable pin the customer confirms; Maps loaded only on the
   address step; NEXT_PUBLIC_GOOGLE_MAPS_API_KEY from .env.local; a test double in all
   automated tests. Extend the CSP for Google only on the checkout routes.
4. Steps: address -> delivery (fast ETA or slot) -> payment timing (only options admin
   allows; pay-now shows the hold time and "Payment opens soon") -> review -> place
   order (one idempotency key per attempt, reused on retry). Handle 409 price_changed
   (show new totals, ask to confirm), out_of_stock (name lines), slot_full,
   address_outside_zone. Never show success before the server answers.
5. Confirmation and order tracking pages (status history in plain words); replace
   "Checkout opens soon". Header: Shop/Meal kits links (UX-7), KI-035b if touched.
6. Budgets for /basket, /sign-in and checkout routes measured and reported (plan §7).
7. After WS-3 merges to main: merge main into this branch (no rebase), run the
   real-backend spec that places an order under production settings, then hand over.
Tests: Vitest, Playwright at 360/768/1280 + 200% text, axe, real-backend order spec.
```

---

## WS-5. Architect

The Architect reviews contract v0.4.0 when WS-3 publishes it, then runs the Stage 4 integration review (plan §12). The Architect writes only to feature branches; the owner merges.

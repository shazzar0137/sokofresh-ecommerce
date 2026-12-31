# Phase 7 backend: completion report

_Backend chat, Phase 7 (plan `docs/PHASE_7_PLAN.md`, approved D-103). One PR at a time: K1, B1, B2, K2, B3, B4, B5. This file is updated at each milestone; the newest report to the Coordinator is at the top._

## B1: payments and staff checking (2026-12-31)

Branch `feature/phase-7-payments` from `main` `0f98787`. Draft PR, base `main`.
Contract **v0.5.1** (text only) needs the Coordinator's acknowledgement in the PR.

### What is built

- **M1 records and rules.** Order status `awaiting_verification` (O-14 fields widened to 25 characters). `Payment` (one M-Pesa code), `PaymentEvent` (append-only history), `PaymentRefusal` (every 409, for staff). Database rules: a code cleaned and unique for good, rejected ones included; `paid` only with the exact amount; one paid, one waiting and one late code per order; history and payments never deleted; code, sender, time and key never change; the expected amount always equals the order total (triggers). The payer's number lives only on the payment. `PaymentGateway` with `ManualPochiGateway`; production refuses a test gateway at start-up.
- **M2 customer sends a code** (`POST /orders/{reference}/payments`): Idempotency-Key, 10 an hour, the payment time checked under the order lock with one clock reading; the order waits for staff and its hold stops expiring; a late code is kept and revives nothing; "code already used" never says whose order. Pay on delivery has its own rule (rider at the door). Orders waiting for a check count as open (`max_open_orders`); slots already counted them (tested).
- **M3 staff queue in admin** (Payments → Payments, oldest first, ⚠ after 30 minutes): mark paid (exact amount and D-107 name check), found with the wrong amount (refund due), not found (new payment time; the third cancels), reopen; move a code and record a refund are superuser-only. Refused-codes list. "Payment checkers" group; the Pochi number and name are superuser-only, audited, with a 7-day warning. Staff guide: `backend/documentation/admin/ADMIN_GUIDE.md` § Payments.
- **M4 races on real PostgreSQL** with threads, each with a control that fails when the guard is removed: two checkers; mark paid against cancel; a code against expiry, both ways round (job first; request first while the hold ends); the same code on two orders.

### Tests (real commands, local PostgreSQL 16)

| Check | Result |
|---|---|
| `uv run pytest` (full backend) | **1628 passed** (1455 at K1; B1 adds the payments tests and adapted order tests) |
| Payments tests (`apps/payments`) | 158: models 23, gateway 13, submit 41, decisions 23, admin 13, races 29, review fixes 16 |
| Races at `PAYMENT_RACE_RUNS=20` | **104 passed** (5 races × 20 + 4 controls) |
| `ruff check`, `ruff format --check`, `makemigrations --check` | clean, no changes |
| `spectacular --fail-on-warn` | 0 warnings; identical to `shared/contracts/openapi.yaml` (v0.5.1) |
| Migrations up, down (payments to 0003 and zero, store 0005, orders 0005), up on a clean database | OK |
| Frontend: `api:check`, `typecheck`, `lint`, Vitest | types up to date, 0 errors, clean, **942 passed** |
| Frontend: `build` + `check:production` | passed; page sizes unchanged from main (largest 169.8 kB) |

### Independent reviews (read-only agents that did not write the code)

| Reviewer | Question | Result |
|---|---|---|
| security-auditor | Can anyone get goods without paying, pay or refund themselves, or reach others' data? | No Critical or High. Medium SEC-B1-01 (a checker deciding their own order; refund without a statement check) **fixed**; SEC-B1-02 (a code another customer also claimed) **fixed**: red warning, superuser decides; SEC-B1-03 (fake codes hold stock) **owner question KI-055**. Low 04–08 **fixed** (04 and 05 as below; move only within one customer; Pochi name change warns; no codes in the admin log) |
| code-reviewer | Do money, order and stock always agree? | **High H1 fixed:** a reopened code found on an order already paid gave an error page; now `refund_due` (`already_paid`). Medium M1 (attempts changed after reopen on an ended order) and M2 (retry after a move gave an error page) **fixed**. Low L1/L2 contract wording **corrected in v0.5.1**; L3, L4, L5 **fixed** |
| general-purpose | Races and the race tests | No High. **Medium fixed:** the hold could end between two clock readings, losing a real payment behind an error page; now one reading per request (`transition(now=...)`), with a test that failed first. L1–L4 fixed as above. Race-test weaknesses fixed: test 3 rebuilt as two forced orders with a narrow control; lock-wait check limited to this database. Noted for B5: run the gateway's after-commit call so a failure never answers 500 |

Every fix has a test that failed before it (`apps/payments/tests/test_review_fixes.py`, the rebuilt race 3). No Critical or High finding is open.

### Decisions made within the approved plan

- **D-109:** attempts recorded on the payment (`used_attempt`, payments 0004); paid twice becomes refund due; the staff safety rules; one clock reading; the v0.5.1 wording.

### Contract

- **v0.5.1 (text only, needs Coordinator acknowledgement):** P-1 is built, so its 501 and "until B1" text are removed; the refund sentence states D-107; two staff-side table rows match what the database allows (reopen while another code waits is refused; a move goes only to the same customer's order with no code waiting, late or found). No path, field, status, problem code or success shape changed; regenerated types give no frontend code change.

### K2 proposal (v0.6.0): public shop contact

Facts: `StoreSettings` already has `support_phone`, `whatsapp_phone` and `support_email`, and public `GET /api/v1/store-settings` already returns them (null when blank). Proposal for v0.6.0:

1. Keep those three fields as the **one public shop contact**; no second set.
2. Add `contact_hours` (text, e.g. "Mon–Sat 8:00–18:00", null when blank), so the pay screen and refused-code messages can say when someone answers.
3. Document in the contract which screens show it: the payment refusals (`mpesa_code_used`, `payment_attempts_exhausted`, refund due) and the order page. The frontend shows WhatsApp first when set, else the phone.
4. Store-setting rule: the public numbers must never be the Pochi number field's value unless the owner chooses so (admin help text only, no check), because the Pochi number is for payments only (D-107).

Waiting for the owner: the shop's real contact values are typed in admin by the owner, never in chat or code.

### Waiting for the owner

- **KI-055** (fake codes holding stock): choose (a) at most 2 orders waiting for a check per customer (recommended), (b) pay on delivery only after repeated rejected codes, (c) a long automatic end outside shop hours, or accept the risk.
- Merge the B1 PR ("Create a merge commit") after the Coordinator acknowledges v0.5.1 and CI is green.

### Next

B2 (django-tasks-db proof first), then K2 (v0.6.0), as planned. B5 (Daraja sandbox) is not started.

### Report to the Coordinator (ready to paste)

```
Workstream: Phase 7 backend, B1 payments and staff checking
Branch: feature/phase-7-payments (from main 0f98787)
Exact commit: see the PR head (CI checked on it)
PR: draft, base main
Milestone: B1 M1–M4 built; three independent reviews done and fixed
Tests run: backend 1628 passed; payments 158; races 104/104 at 20 runs;
  ruff, format, makemigrations, spectacular (0 warnings, identical) clean;
  migrations up/down/up OK; frontend api:check, typecheck, lint, Vitest 942,
  build and check:production passed
Reviews: security-auditor (no Critical/High; Mediums fixed, SEC-B1-03 to owner
  as KI-055); code-reviewer (High H1 fixed; M1, M2, L1–L5 fixed or worded);
  general-purpose races (Medium clock race fixed; race test 3 rebuilt)
Contract changes: v0.5.1 text only — 501 removed (P-1 built), D-107 refund
  sentence, two staff-side rows reworded (reopen while another code waits is
  refused; move only within one customer's orders). Please acknowledge.
Decisions: D-109 (within the plan)
Waiting for owner: KI-055 (fake codes holding stock); merge after acknowledgement
Blocked: nothing
Next step: B2 (django-tasks-db proof first), then K2 v0.6.0 (shop contact proposal
  in the report)
```

## K1: payment contract v0.5.0 (2026-12-25)

### Agreed (2026-12-30)

**Contract v0.5.0 AGREED at `e9a79a0`** by the Coordinator (D-105). `main` with F0 (PR #25) merged into the branch (merge commit, no rebase); both sides' notes kept in `00_HANDOVER.md` and `03_PENDING_WORK.md`. Owner answered OW-1 (D-107): staff match code, exact amount and sender's name (contact the customer first if the name differs); Pochi number for online orders only; before a refund the owner confirms the payer's number with the customer and checks its M-Pesa name. No contract shape or generated text changed after `e9a79a0`. Checks after the merge: see the commit message and the reply to the Coordinator.

### Coordinator gate, round 1 (on `166041e`): changes requested, now made

PD-1 to PD-10 accepted; no new field for late-code limits. Requested and done in the next commit:
1. **Every 409 refusal is listed for staff** (customer, order, code, reason), once per customer, order and code; money found is refunded. "Records nothing" corrected. `order_already_paid` text now fits refunded orders ("We have already found a payment for this order"); `payment_not_expected` text no longer mentions a rider.
2. **`payment_pending`**: CONTRACTS.md now matches the OpenAPI rule; on an expired or cancelled order only late codes count.
3. **`payment_instructions`** is null when no Pochi number is set and once `reserved_until` has passed; never a placeholder number.
4. **`payment_attempts_left`** keeps its value after the order ends (0 on a cancelled order = third rejection); a reopened code gives its attempt back.
5. **Rows for reopened and moved codes** (order, payment, attempts, stock); neither revives an expired or cancelled order.
6. **Refund destination and the payer's number are pending OW-1** (Pochi may hide the payer's number); PD-11 reworded.

Checks after the changes: backend **1455 passed** (new gate test); spectacular identical, no warnings; ruff clean; no migration; frontend typecheck, lint, api:check clean, Vitest **929 passed**, build and size check passed (`/basket` 169.9 kB). No new review agents for this round: the changes are text the Coordinator specified, checked by the new contract test.

| Item | State |
|---|---|
| Branch | `feature/phase-7-contract-payments` (from `origin/main` `ab07662`) |
| PR | Draft, base `main` (link in the PR list; the owner merges with "Create a merge commit") |
| Status | **Contract DRAFT, waiting for the Coordinator's contract gate.** B1 does not start until it is recorded as agreed |

### What is in it

- **New endpoint** `POST /api/v1/orders/{reference}/payments` (header `Idempotency-Key`, body `mpesa_code`), documented with every answer of plan §3.3. It needs sign-in and CSRF, is never cached, and **answers 501 `not_implemented`** until B1. No payment logic.
- **Order fields:** `payments` (every code, newest first), `payment_status` (order-level, by precedence, so a refund due is never hidden), `payment_attempts_left`, `payment_instructions` (Pochi number and name, only while a pay-now order waits for payment); order status `awaiting_verification`; `OrderSummary.payment_status`; `PaymentStatusEnum`, `PaymentMethodEnum`; five payment problem codes; limit `payment_submit` 10 per hour (`DJANGO_THROTTLE_PAYMENT_SUBMIT`, documented in `.env.example`).
- **O-14 built:** the "not merged" basket notice gives each item's quantity. Notices saved before this version count each item as one.
- **Before B1**, the server sends true values: no payments, no instructions, 3 codes left on pay-now orders (Pay now is off, P7-2).
- Text: `shared/documentation/CONTRACTS.md` "Phase 7: contract v0.5.0" (outcome table, 409 order, check order, F1 notes, points PD-1 to PD-11, owner question OW-1); change-log row; `backend/documentation/api/API.md`.

### Tests (real commands, local PostgreSQL 16)

| Check | Result |
|---|---|
| O-14 tests written first | `pytest apps/basket/tests/test_basket_api.py -k "not_merged or did_not_fit or before_v050 or full_basket"`: **3 failed** without the service change, **3 passed** with it |
| Backend full suite | `uv run pytest -q`: **1454 passed** |
| Contract | `manage.py spectacular --fail-on-warn`: no warnings; output identical to `shared/contracts/openapi.yaml` |
| Lint, format, migrations | ruff check and format clean; `makemigrations --check`: no changes (no model change in K1) |
| Frontend (Node 24) | `npm run typecheck`, `lint`, `api:check` clean; `vitest run`: **929 passed**; `build` + `check:production` passed |
| Page sizes (Brotli-11) | `/basket` 169.9 kB (main 169.8), `/orders` 166.4 kB (main 166.3), storefront 164.7 kB; `/sign-in` 203.1 and `/checkout` 173.8 are F0's work (D-102) |
| Browser end-to-end | Not run locally; CI runs it |

### Independent reviews (read-only agents that did not write the code)

| Reviewer | Found | What happened |
|---|---|---|
| `code-modernization:security-auditor` | 0 Critical, 1 High, 2 Medium, 4 Low | **SEC-001 (High):** "paid" = "on the statement with the exact amount" lets an unrelated payment to the same Pochi number, or someone else's code, be claimed. Refund destination fixed in the contract (only to the sending number); the evidence rule (sender check, a Pochi number only for online orders) is the owner's open decision **OW-1**. SEC-002 unlimited late codes → at most 3 late codes per order, one checked at a time. SEC-003 indefinite holds → the open-order count of `awaiting_verification` is now a rule of this version; the P7-4 alert is B1. All Low items taken into the text |
| `code-modernization:architecture-critic` | 3 High-level "must change", 7 Medium, 5 Low | Third rejection cancels the order (PD-9); `payments[]` plus order-level status instead of latest-only (PD-10); overdue hold expired first; missing outcome rows added; `amount_kes` removed from codes and instructions; key scope; enum named `PaymentMethodEnum`; F1 notes; payer's number from the statement only (PD-11); Low items fixed |

Review notes kept for B1: whether replays count toward the hourly limit; whitespace cleaning tests (non-breaking spaces, tabs); ASCII-only capitals; the staff-list entry of an `mpesa_code_used` refusal must survive the rollback; record which Pochi number was shown on each payment; tests for moved and reopened codes; no `mpesa_code` or Pochi number in logs. For B5: create a sandbox payment record only once a receipt code exists.

### Decisions made within the approved plan

- **O-14 built in K1** (not B1 M1), so the server never breaks the published shape (PD-7).
- **Frontend files touched only where CI needs them** with the regenerated types (PD-8): `schema.d.ts` (generated); one shared short placeholder for the five codes in `errors.ts` (kept short because `/basket` is 169.9 of 170 kB); a placeholder `awaiting_verification` label in `checkout-format.ts`; new fields in two mock fixtures; the mirrored merge unit test. All wording is for WS-4 in F1.
- **Contract points PD-1 to PD-11** for the Coordinator (CONTRACTS.md).

### Waiting for the owner

- **OW-1** (with plan §11.4): how staff check a Pochi payment, and whether the sender's number or name must match the customer before `paid`. B1 builds the queue and marks this step pending until it is decided.

### Next

Coordinator's contract gate on this draft. Meanwhile B1 preparation is read-only (no B1 code before the contract is recorded as agreed).

### Report to the Coordinator (ready to paste)

- **Workstream, branch, exact commit, PR:** Backend K1, `feature/phase-7-contract-payments`, commit and draft PR link in the PR (base `main`).
- **Milestone finished:** K1 contract v0.5.0 DRAFT (payments + O-14); endpoint answers 501 until B1.
- **Tests run:** backend `uv run pytest -q` 1454 passed; O-14 tests 3 failed before / 3 passed after; spectacular identical, no warnings; ruff clean; makemigrations no changes; frontend typecheck, lint, api:check clean, vitest 929 passed, build + size check passed (`/basket` 169.9 kB).
- **Reviews:** security-auditor (1 High SEC-001 → refund destination fixed, evidence rule = OW-1; 2 Medium fixed in text; 4 Low fixed); architecture-critic (all "must change" items fixed: third rejection cancels, `payments[]` + order-level status, overdue hold, outcome rows, enum name, key scope).
- **Contract changes:** v0.4.2 → v0.5.0 DRAFT, additive (one new endpoint, new required order and summary fields, one order status, new codes, O-14 `quantity`).
- **Decisions made within the approved plan:** PD-1 to PD-11 in CONTRACTS.md; O-14 built in K1; minimal frontend placeholders.
- **Waiting for the owner:** OW-1 (payment evidence rule and sender check).
- **Blocked or unfinished:** B1 waits for the contract gate.
- **Next step:** Coordinator reviews and records v0.5.0 as agreed (or asks for changes); then B1 on `feature/phase-7-payments`.

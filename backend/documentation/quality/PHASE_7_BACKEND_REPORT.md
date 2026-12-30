# Phase 7 backend: completion report

_Backend chat, Phase 7 (plan `docs/PHASE_7_PLAN.md`, approved D-103). One PR at a time: K1, B1, B2, K2, B3, B4, B5. This file is updated at each milestone; the newest report to the Coordinator is at the top._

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

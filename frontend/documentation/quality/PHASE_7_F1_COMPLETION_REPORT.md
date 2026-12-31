# Phase 7 F1: payment screen (frontend) — completion report

Branch `feature/phase-7-payment-screen`, from `main` = `4fe5821` (PR #24 and PR #25 merged). Contract **v0.5.0, agreed at `e9a79a0` (D-105)**. Coordinator rulings of 2026-12-31 (FG-1 to FG-4, refund wording, refund due on a confirmed order) applied.

> **The real backend is not proven.** P-1 (`POST /api/v1/orders/{reference}/payments`) answers 501 on Django until B1. The screen is tested against mocks checked against the contract (MSW in Vitest, the stub backend in Playwright). The real-backend journey runs once B1 is merged.

## 1. Result

On the order page, a pay-now order shows the payment details:
- the Pochi la Biashara number and name;
- the exact amount, with a copy button;
- the order number;
- the time left to pay;
- "M-Pesa charges may apply." (no figure).

The M-Pesa code field opens from the button "I've paid: enter the M-Pesa code" (D-108).

States: waiting to pay, being checked, paid, not found (send again, with tries left), time ended (a late code can still be sent), late code being checked, refund due, refund sent, details not available, pay on delivery, and nothing to pay.

- A lost answer never says "not paid". The page says "We're checking your code", and "Send it again" repeats the same Idempotency-Key.
- The page never decides that an order is paid. Every state comes from the server's `status`, `payments` and `payment_status`.
- "You haven't been charged" is used nowhere. The order badge for an expired order now reads "Time to pay ended", not "Not paid in time".
- Refunds: "We'll send your money back" while the refund is due, and "Your refund has been sent." once it is sent. The page never says where the money goes (OW-1, D-107).
- A confirmed order with `refund_due` (the customer paid twice) shows both facts and never suggests the order is cancelled.
- Pay now and pay on delivery follow the order's `payment_timing`. A pay-on-delivery order that is cancelled before delivery with no codes says "There's nothing to pay for this order."
- Staff decisions are not pushed to the page. The order is read again every 30 s while a code is being checked, and on focus.

## 2. Sizes (D-102: 170 kB Brotli-11, CI `check-production-build.mjs`)

| Page | `main` before | F1 |
|---|---|---|
| `/orders/<ref>` pay now (new in CI) | 168.1 | **167.1** |
| `/orders/<ref>` pay on delivery (new in CI) | 179.4 | **165.3** |
| `/`, `/shop`, `/meal-kits`, product | 164.7 | 162.0 |
| `/basket` | 169.9 | 167.0 |
| `/orders` | 166.3 | 163.3 |
| `/sign-in` | 164.9 | 161.9 |
| `/checkout` (signed out / saved address) | 166.2 | 163.8 |
| `/checkout` signed in, new address | 169.4 | 166.9 |

How the order pages fit:
- **Order-list link.** "All your orders" no longer prefetches the order list. On `main` that prefetch put pay on delivery over the limit.
- **On-demand parts.** The pay panel is in three parts that download only when needed: details (pay now), status (checking, paid, refunds), and the code field (after the press). The code-sending logic downloads when the customer focuses the field or sends.
- **Label.** `ui/label` is now a native `<label>`.
- **Query library.** The basket shell in the header watches the basket count from the cache (`enabled: false`). This puts the TanStack Query code in the layout's first JavaScript, which every page already loaded. Pages no longer download a second copy of it with the header's live basket, saving 2.4–2.9 kB on every page (KI-053).

CI now measures both order pages: a signed-in made-up customer on the stub, and a view check that fails if the pay panel or the pay-on-delivery text is missing.

## 3. Tests (run on `b24f89a`)

- **Type check, lint and API check:** pass. `api:check`: the generated types match the contract.
- **Vitest:** 65 files, **1000 passed**. New tests:
  - `payment-mock.contract.test.ts` (12): mock requests and answers validated against `openapi.yaml`.
  - `payment-view.test.ts` (21).
  - `payment-attempt.test.ts` (7), including that a 501 ends the attempt.
  - `pay-panel.test.tsx` (16): every state, copy buttons, format check, send, lost answer with the same key, refusals, 501, no Pochi number, paid twice, time ended with a late code, three not-found codes, refund due and sent, pay on delivery, nothing to pay, the 30 s refresh, a typed code surviving the time running out, and axe.
  - `pay-panel-offline.test.tsx`: the sending code fails to download, so nothing is sent.
  - `basket-shell-key.test.ts`.
  - Tests written first and seen to fail before the code: the mock contract tests, payment view, payment attempt (incl. 501), the order-page wording, C-1 and the typed-code test. Review fixes for focus and announcements were tested after the change.
- **Playwright** (production build, stub): **266 passed, 42 skipped, 0 failed** (12.1 min). New `payment.spec.ts` runs at 360 and 390 px (mobile project) and 768 px (desktop). It covers details, no horizontal scroll, axe, a keyboard-only send with focus on the new heading, staff not finding the code, a second code found, then paid.
- **Production size check:** passed (§2).
- **Not run:** the real-backend journey (P-1 is 501 until B1).

## 4. Independent reviews (read-only subagents that did not write the code)

| Reviewer | Question | Result |
|---|---|---|
| Security auditor | What is shown and kept? | No Critical, High or Medium. Codes and the Pochi details are never logged, stored or put in URLs; CSRF is on; the key rules are correct. Low findings: LOW-2 fixed (`payment.spec.ts` excluded from real-backend runs); LOW-3 fixed (after a lost answer, a 401 shows Sign in); LOW-1 and LOW-4 recorded in KI-054. |
| Accessibility + UX copy (skills `design:accessibility-review`, `design:ux-copy`) | WCAG 2.2 AA and wording | **C-1 fixed:** a pay-on-delivery order with a refund due, or paid early, said "won't be delivered" or "pay when it arrives"; it now shows paid, with the refund. **H-1 to H-5 fixed:** focus on the new heading after a send; the rejection is the heading; the field is focused only after a press; a typed code survives the time ending; "Time to pay ended"; the lost-answer notice is in a status region. Medium fixed: M-1 (no repeated sentence), M-2 (no copy on order number), M-3 (no field once codes are used up), M-5 (order-page load-failure text), M-6 (loading label), M-7 (wrapping at 360 px), and part of M-4 (focus stops after the check ends). Low fixed: L-2, L-3, L-4. Not fixed: M-8 (time warning), M-9 (number grouping), L-1, L-5, L-6, L-7, recorded in KI-054. |
| Performance optimizer | Splits, waterfalls, duplicates | Splits correct. Fixed: MEDIUM-1 (status part preloaded on opening the field), MEDIUM-3 (field remount), MEDIUM-4 (stale "checking" notice; settled before render), LOW-1 (sending code loads on focus). Duplicate query library: step 1 done (KI-053). Recorded in KI-053 and KI-054: the API-client copy (step 2, needs D-072 amended), HIGH-1 (session → order → panel chain, mostly from before F1), MEDIUM-2 and LOW-3. |

No Critical or High finding is open.

## 5. Decisions (D-108)

- **Code field behind a button.** It opens on "I've paid: enter the M-Pesa code" (or "Already paid? Enter the M-Pesa code" after the time ends) and takes focus then. This keeps the pay-now order page within 170 kB. The accessibility review judged it acceptable. With KI-053's saving the page now has 2.9 kB of headroom, so showing the field at once could be reconsidered (+~2 kB).
- **Query library in the layout's first JavaScript** (via a cache-only basket count in the header shell). Every page's measured total went down. The API client is not hoisted, because that moves code into first load on pages that don't fetch, which needs D-072 amended.
- **501 is a clear answer.** It ends the attempt ("You can't send M-Pesa codes here yet").
- **Expired orders.** The badge reads "Time to pay ended"; the explanation reads "The time to pay ran out, so this order won't be delivered."

## 6. Open items

- **Real-backend journey:** waiting for B1 (run `real-backend.spec.ts` plus the pay steps against Django).
- **KI-053:** the remaining duplicate API client (about 3.2 kB) on the order, orders and checkout pages.
- **KI-054:** F1 follow-ups (sign-out clearing in-memory attempts; device-clock skew; time warning; session → order → panel chain; smaller copy and announcement points).
- **Contact details** for "please contact us" are not in the app yet (owner to supply a number or WhatsApp link).

## 7. Follow-up after acceptance (2026-12-31)

The Coordinator accepted F1 at `e1e5a88` and ruled:
- KI-053 stays open and D-072 is unchanged.
- The code field stays behind the button.
- "Please contact us" gets its contact from Store settings in contract v0.6.0, so nothing is hard-coded.
- The pay screen must follow the server's clock before Pay now is switched on.

Work done:
- **Merged `main`:** PR #27 (npm audit fix) was merged in at `a5c85e1`, with no rebase.
- **Follows the server's clock (KI-054):**
  - The difference between the phone and the server comes from the `Date` header of the order answer.
  - While the server gives the payment details, they stay on screen, whatever the phone's clock says.
  - The time left is counted on the server's clock.
  - After the end, the page asks the server again every 15 s.
  - "Time ended" is shown only once the server's time is known and the server gives no details.
  - A failed background refresh keeps the order and the payment details on screen, with "We couldn't refresh this order… Try again". Before this, it replaced the whole page.
- **New tests:** phone clock one hour fast; phone clock one hour slow; server time not yet known; a failed refresh; the server-clock unit tests. The fast-clock, not-yet-known and failed-refresh tests failed on the old code.
- **Independent review** (code reviewer): no Critical or High.
  - The Medium finding (a failed refresh hid the details) and Low 2 (the phone's clock without a server time) are fixed.
  - Low 3 (a phone clock changed while the page stays open) and Low 5 (the checkout's just-placed link uses the phone's clock) are recorded in KI-054.

## 8. Report to the Coordinator

See the block in the final chat message; it is identical to this report's summary.

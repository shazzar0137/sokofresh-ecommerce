# Phase 6 WS-4 — Frontend: Product Page and Checkout: Completion Report

_Branch `feature/phase-6-frontend` (from `main` `39c74bf`, after WS-2 / PR #16), PR to `main`. Written 2026-12-17. Plan: `docs/PHASE_6_PLAN.md` §§6, 7, 8, 10. Contract v0.4.0 (agreed 2026-12-17). Decision D-095; residuals KI-038._

**Status (updated 2026-12-23): `main` (PR #17 WS-3, PR #19; contract v0.4.1) merged into this branch; the new answers are handled and the real-backend order test passed against production-settings Django (see §8). PR #18 open, not merged.**

## 1. What was built

| Milestone | Result |
|---|---|
| **M1** Product page (D-084) | `/products/[slug]` from the existing endpoint and generated types. Stock words follow D-079. It has loading, not-found, error and retry states, and keyboard, screen-reader and phone layouts. A product card's name links to its page (no viewport prefetch). First view **164.6 kB** Brotli-11, in the budget check |
| **M2** Contract | v0.4.0 copied exactly from the backend's agreed commit `25149d3` (`openapi.yaml`, `CONTRACTS.md`, generated `schema.d.ts`, `errors.ts`); `api:check` passes. Mocks of C-1…C-9 (`src/mocks/fixtures/checkout.ts`) follow the contract's order of checks, the idempotency table and the 409 order; **23 contract tests** check every request and answer against the OpenAPI schemas. No field was invented and no type was patched by hand |
| **M3** Address and map | `AddressPicker` and `MapView` are the only Google-aware components (`@vis.gl/react-google-maps` 1.10.2, owner-approved). They load with `React.lazy` **only when the new-address form opens**. Places Autocomplete (New) is limited to Kenya, with one session token per search. The draggable pin can be moved by tapping the map or with "Move the pin" buttons (10 m or 100 m steps). "Put the pin in the middle of the map" places the first pin without search. The customer confirms the pin; any move asks again. The key comes from `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (`.env.local`); without a key, new addresses are refused with a message. The CSP adds Google's documented hosts on `/checkout` only (https only, no `'unsafe-eval'`). Tests use a stand-in Google script, so no Google calls are made |
| **M4** Checkout flow | `/checkout`, signed in: address → delivery (fast arrival estimate, or a slot) → payment timing (only the store's allowed options; pay now explains the hold and "Payment opens soon") → review → Place order. Totals always come from the server. One key per attempt, kept only when the outcome is unknown (§2). `price_changed` shows the fresh totals and needs "Use the new total" before sending again. `out_of_stock` names the items. Slot, area, pin and payment problems send the customer back to the right step and keep the rest. "Order placed" appears only after the server's 201/200 |
| **M5** Order pages | Confirmation (`/orders/[ref]?placed=1`), `/orders` (paginated) and order detail with status history in plain words, showing only customer fields. The pay-now countdown shows only while waiting for payment. "Checkout opens soon" is replaced by a Checkout link. Header: Shop and Meal kits links (UX-7), "Your orders" in the Account panel, and the panel under its button from desktop width (KI-035b) |
| **M6** Tests and quality | §3 (tests), §4 (sizes), §5 (reviews) |

## 2. Idempotency key: how it works

- **New key:** each press of Place order starts a new attempt with a new UUID.
- **Automatic retries:** these happen only when there is no answer (network error, timeout, 502/503/504). They send the same key and the same body, at most twice.
- **When the outcome is unknown:** that is no answer, any 5xx, or an answer that can't be read. The attempt is kept by `CheckoutFlow`, outside the review step, so leaving and coming back keeps it. The next press repeats it with the same key, and the server then replays the original order rather than making a second one.
  - If the customer changes the request instead and the basket turns out empty, the page shows the order placed in the last 15 minutes.
- **Answers that change nothing:** any 4xx means the server recorded nothing, so the next press is a new attempt.
- **Changed details:** accepting new totals, or changing the address, slot or payment, changes the body and therefore the key. A changed body can never reuse a key (`place-attempt.ts` refuses).
- **Double press:** the button and an in-flight guard stop a second request. Correctness still relies on the backend's idempotency.

## 3. Tests run (actual results)

| Check | Result |
|---|---|
| Vitest | **905 passed** (55 files): unit; component (`checkout.test.tsx` 39 cover states, validation, API errors, the key lifecycle including re-entry, focus and axe; `address-picker.test.tsx` 7 use Google stand-ins); contract (23). Coverage: lines 93.96 %, functions 90.52 %, branches 85.61 % (thresholds 90/90/85) |
| Playwright, stub backend, fresh build | Full suite before the last fixes: **258 passed, 39 skipped, 1 failed**. The failure was a new 320 px + 200% text check on the address form, now fixed. Re-run after the fixes: `checkout.spec.ts` **26 passed / 4 skipped**; `accessibility`, `visual`, `catalogue` **93 passed / 9 skipped** |
| ESLint, TypeScript, `api:check` | clean |
| Production build + `check:production` | passed (§4) |
| Checkout E2E (`checkout.spec.ts`) | every step at **320/360/768/1280 px**, also with 200% text; keyboard; focus; accessible names; axe. Failure cases: pin outside the area, price change, out of stock, no answer with retries, slot full, signed out, another customer's order. Google calls are counted (none before the form opens; only the stand-in script after) |
| Real-backend order spec | written (`real-backend.spec.ts`, last test); **not run**: the backend in `main` has no checkout routes yet, so it skips with that reason. Runs after WS-3 merges into this branch |

Skipped tests are those that run in one project only, the real-backend spec (it needs Django), and CI-only screenshots. Locally, `check:production` reports `/design-system must return 404` when the build was made by Playwright (that build switches on the design system for its tests); CI builds without it.

## 4. First-view JavaScript (Brotli-11, 360 px, 3 s idle, 1 kB = 1000 bytes; stub data)

Re-measured **2026-12-23** after merging `main` (v0.4.1), on the build with the KI-048 fix: storefront 164.6 kB (unchanged); `/basket` 171.0; `/sign-in` 214.1; `/checkout` signed out 183.3; `/checkout` signed in with no address **198.9** (+1.2 kB for the v0.4.1 messages and quote handling; under the proposed 205 kB ceiling, 0.9 kB over the proposed 198 kB target); `/orders` 177.3. The table below is the 2026-12-17 measurement.

| Page | Size | Note |
|---|---|---|
| `/`, `/shop`, `/meal-kits`, `/products/sukuma-wiki` | **164.6 kB** | ceiling 170, target 165 (was 164.4: +0.2 for the checkout fallback messages) |
| `/basket` | 170.9 kB | reported |
| `/sign-in` | 214.0 kB | reported (Turnstile is from another origin, so not counted) |
| `/checkout`, signed out or with a saved address | 182.9 kB | reported |
| `/checkout`, signed in **with no saved address** (form opens at once) | **197.7 kB** | AddressPicker + vis.gl chunk 15.3 kB; Google's script is from another origin, so it is listed, not counted |
| `/orders` | 177.2 kB | reported |

**Proposed budgets (for the owner; the performance reviewer's numbers):**

| Page | Ceiling | Target |
|---|---|---|
| `/checkout`, signed in with no address | 205 kB | 198 kB |
| `/checkout`, with a saved address | 188 kB | — |
| `/orders` | 182 kB | 177 kB |
| `/basket` | 175 kB | 171 kB |
| `/sign-in` | 220 kB | 214 kB |

`/sign-in` should be followed up to bring it below 200 kB. The build check reports these pages but does not yet fail on them. `measure-first-view.mjs` can now measure a signed-in view (`MEASURE_COOKIE`).

## 5. Independent reviews

There were four distinct read-only reviewers, none of whom wrote the code:

- **Frontend:** `feature-dev:code-reviewer`.
- **Security:** `code-modernization:security-auditor`.
- **Performance:** `vercel:performance-optimizer`.
- **Accessibility:** there is no dedicated accessibility agent type, so a `general-purpose` agent was given a WCAG 2.2 AA specialist brief.

All four first stopped at an account usage limit and were resumed after the reset. The frontend reviewer had no shell, so it reviewed by reading only.

**Results:**
- **Critical or high, security:** none found.
- **High, accessibility:** one, A-1, fixed.
- **Medium:** all fixed except A-7 and P-1, which are decisions for the owner.

| ID | Finding | Action |
|---|---|---|
| F-1 Medium | Kept key lost when the review step remounts (Change, back) | **Fixed**: attempt kept by `CheckoutFlow`; basket-empty after an unknown outcome shows the recent order; test |
| F-2 Low | Old slots offered while the quote reloads after `slot_full` | **Fixed**: loading state while re-reading |
| F-3 Low | "Thank you" on any `?placed=1` | **Fixed**: only for awaiting payment / confirmed |
| F-4 Low | A removed payment option never comes back | **Fixed** in part: "Check again" when none are left; otherwise cleared on reload (KI-038) |
| S-1 Low | `/orders/%25` threw instead of 404 | **Fixed** |
| S-2 Low | After placing, the order page kept checkout's CSP (client navigation) | **Fixed**: full page load |
| S-info | Key restrictions, quotas, privacy notice naming Google, production check for an empty key / `DEMO_MAP_ID` | Recorded for Phase 8 / go-live (KI-038) |
| A-1 High | First pin impossible without search or a map tap (keyboard) | **Fixed**: "Put the pin in the middle of the map"; E2E keyboard test |
| A-2 Medium | 10 m steps only | **Fixed**: 100 m step choice |
| A-3 Medium | Same pin message not re-announced | **Fixed** |
| A-4 Medium | "Use {area}" lost focus | **Fixed**: focus to the area field |
| A-5 Medium | "Use the new total" lost focus | **Fixed**: focus to Place order; announced |
| A-6 Medium | Order page re-focused the heading on every refresh | **Fixed**: once; status change in a polite live region |
| A-7 Medium | Pay now offered while payment isn't built (the hold will run out) | **Owner decision** (store setting `allow_pay_now`); kept as the plan says (KI-038) |
| A-8 Low | Alerts also focused (read twice); step notices compete with heading focus | **Fixed**: alerts not focused; step notices described by the focused heading |
| A-9 Low | Missing-choice errors not tied to the radios | **Fixed**: focus first radio, group description |
| A-10 Low | Order page buttons disabled while focused | **Fixed**: `aria-disabled`, page change announced |
| A-11 Low | Text item inside the listbox | **Fixed**: attribution moved outside |
| A-12 Low | `aria-label` on `<dl>` | **Fixed**: named group |
| A-13 Low | Header visual order vs HTML order (tablet/desktop) | Recorded (same as the accepted A11Y-4 pattern; KI-038) |
| P-1 Medium | `/checkout` budget measured signed out, not the first-order view | **Measured** (197.7 kB) and used for the proposed budget; CI measuring it waits for the owner's budget (KI-038) |
| P-3 Low | Product photo hint too late in a streamed page | **Fixed**: `fetchPriority="high"`, eager |
| P-6 | Address read waited for the step | **Fixed**: read beside the basket |
| P-8 | Card links prefetched every product page | **Fixed**: `prefetch={false}` on card links |
| P-2, P-7, P-9 | Fallback messages in the shared chunk; lazy review/payment steps; `/sign-in` size | Recorded (KI-038) |

Speculative points (F-5…F-8 and the reviewers' optional extras) were not acted on, except where cheap and listed above.

### CI on the first push (`d308f44`)
- **Secret scan:** it flagged the two Idempotency-Key UUIDs in the mock tests as "generic API key". They are request identifiers, not secrets, so they are on the narrow allow list in `.gitleaks.toml`. A local gitleaks 8.30.1 run now finds no leaks.
- **Frontend coverage:** it was below the thresholds. Tests were added for the address picker, address step, order list and sign-in gate.
  - These tests found one more issue, now fixed: suggestions for older text could show briefly for new text.
- **Playwright on the second push:** one test was flaky. It picked the first open radio before the delivery step had appeared, so it got the address form's pin-step radio instead. It now waits for the step and picks only slot radios.
  - Repeating the spec showed that the shared stub ran out of stock after many orders, so orders in the stub no longer use up stock. The MSW contract tests still do.
  - Result: `checkout.spec.ts` repeated 3 times, **78 passed, 0 flaky**.
- **Backend tests:** they fail on this PR by design until WS-3 merges. The shared contract now describes the checkout routes, and `main`'s backend doesn't have them yet, so the contract tests get 404. **Merge order: PR #17 (WS-3) first.** Then I merge `main` into this branch, and the backend and real-backend checks run on the merged result.

## 6. Security notes

- **Server data:** problem bodies are untrusted. Totals, lines and county are each checked; anything malformed is treated as missing. Everything is shown as React text.
- **URLs:** they carry only the order reference, encoded. No personal data goes in query strings or logs.
- **Keys:** only the public browser key, read from `.env.local`, is in the frontend. No real key is anywhere in the repository. The server key stays in Django.
- **Stand-ins:** the Google stand-in is used only by Playwright. MSW stays out of production (checked by the build).
- **Not checked yet:** leaving out `'unsafe-eval'` has not been tried with a real key.

## 7. For the owner

1. Merge PR #18 after CI is green on the exact head ("Create a merge commit"). WS-3 is already in (see §8).
2. With your own browser key in `frontend/.env.local`, open the checkout once and tell me whether the map loads.
3. Decide the budgets in §4 (`/checkout` with no saved address is now 198.9 kB, just over the proposed 198 kB target, under the 205 kB ceiling).
4. Decide whether to switch off "Pay now" in admin until payment exists (A-7).

## 8. Contract v0.4.1 and the real backend (2026-12-23, WS-5 request)

**Merge.** `origin/main` (`cba3bac`: PR #17 WS-3, PR #19) merged into this branch with a merge commit (no rebase), `e441903`. Contract files and the generated types were taken from main; `npm run api:types` from `shared/contracts/openapi.yaml` v0.4.1 gives the same file and `api:check` passes. `errors.ts` keeps WS-4's wording and adds main's `too_many_open_orders`. PROJECT_STATE and CHANGELOG keep both sides' entries. The frontend v0.4.1 changes are in the same merge commit (its message lists them).

**New answers (D-099, D-101).**
- 409 `too_many_open_orders` at placement: "You have too many open orders right now", with "You already have N order(s) on the way or waiting (the most at one time is L)" when both numbers are valid whole numbers, otherwise a plain sentence; a "See your orders" link; nothing ordered, basket and choices kept; the next press uses a new idempotency key.
- 422 `address_outside_zone` from the quote (CD-10): the address step again, with the same message as at placement; choosing the same address again starts the quote afresh.
- The 501 answers are gone; no code relied on them. Mocks follow v0.4.1 (quote check order; the open-order cap, first among the 409s; overdue holds and finished orders don't count).

**Real-backend run (production settings, local stack: Django 6.1 + PostgreSQL + `next start`, fake Geo service, CI file SMS, stand-in Maps script).** First run: 10 passed, 1 failed: the WS-4 checkout test stopped at the payment step. Cause (found with event logging, not guessed): after sign-in the "we added items to your basket" message covered part of "Review your order"; the mouse press focused the button, the message box scrolled the focused button to the middle of the screen before the release, and the click was lost. A real customer bug in the Phase 5 message box: **KI-048**, fixed (only keyboard focus is moved clear of the message, WCAG 2.4.11) with a component test that fails on the old code. Final run on the final code: **11 passed, 0 failed**; no server errors in the Django log. Real-stack CI needed a stand-in Maps key value so the address form opens (`e2e-not-a-real-key`; Google is never called).

**Other fixes.** Checkout step headings read "Delivery address (done)" (was ", done" with a stray space).

**Tests (actual, final code):** Vitest with coverage **915 passed** (56 files); tsc, lint, `api:check` clean; Playwright checkout specs (stub) chromium desktop + mobile **30 passed, 4 skipped**; real-backend spec **11 passed**.

**First-view JS:** see §4 (storefront 164.6 kB, ceiling 170).

**Independent review (`feature-dev:code-reviewer`, did not write the code).** Scope: the v0.4.1 frontend changes and the three follow-up commits. Limit: it had no shell, so it read the current files rather than the diffs and ran no tests; I ran all tests myself. Result: no Critical, High or Medium. Three Low, all confirmed and fixed with a test each that fails without the fix:
- L1: when the quote had worked before and then answered 422, choosing the same address again refetched over the kept error, so focus stayed on step 2. Now the quote is reset.
- L2: a returning connection re-read a quote that had already answered with an error, which closed a half-filled new address. Reconnect now re-reads only after "no answer" errors.
- L3: "1 orders" is now "1 order".
It confirmed the mock's check order and open-order rules against the contract and `placement.py`, the KI-048 keyboard path, and found no IDOR or sensitive logging.

**Security review of this change (manual).** No new endpoint or data. The CI Maps value is not a key, and gitleaks passes. The message box change only narrows when it scrolls. No logging was added. Rate limits, CSP and production settings are unchanged; the local stack ran production settings, which refuse fakes outside CI as designed.

**CI on the exact head:** see the PR (recorded in 00_HANDOVER at hand-over).

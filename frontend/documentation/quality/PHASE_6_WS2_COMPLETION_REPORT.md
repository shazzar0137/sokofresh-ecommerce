# Phase 6 WS-2 — Frontend Stage 0: Completion Report

_Branch `feature/phase-6-frontend-stage-0` (from `main` `45c21cc`; `main` `9d42785` merged in), PR to `main`. Written 2026-12-16. Plan: `docs/PHASE_6_PLAN.md` §§4, 7 (approved, PR #13), gates G-2 and G-3. Decision D-094._

**Status: quality gate run; PR open, not merged.**

## 1. What changed

| Gate | Result |
|---|---|
| **G-2 Part A**: reproduce the baseline | `scripts/measure-first-view.mjs` implements plan §7 (same-origin scripts without interaction until 3 s network idle, 360 px; after-load and idle chunks count; prefetches excluded; Brotli-11 per file). On `main` it gives **exactly** the plan's figures: 172.7 / 176.0 / 209.6 kB, the same 18 files. The plan's unit is **1 kB = 1000 bytes** (the old CI check divided by 1024, so the same bytes read 168.7). Recorded in D-094 |
| **G-2 Part B**: CI measures the agreed metric | `check-production-build.mjs` fails above **170 kB Brotli-11** on `/`, `/shop`, `/meal-kits`; reports `/basket` and `/sign-in`; per-route raw, gzip-9, Brotli-11, Brotli-5, file count, before/after-load split, prefetches; the old figure printed as "legacy … not the budget". It starts the stub backend when nothing answers at `BACKEND_ORIGIN`, fails if no backend comes up, and refuses to measure a budget page without its product Add buttons (no error-state measurement). Frontend CI installs Chromium for it |
| **G-2 reduction** | The − n + stepper (`basket-control.tsx`) and its idle preload of the change code used to load on page open for every card. Now they load only when the item is in the basket the header has read, or on intent (hover, focus, touch). Storefront **172.7 → 164.4 kB** (target 165, ceiling 170) |
| **G-3** KI-036 | Root cause found and fixed (§2). Real-backend spec **5 runs in a row, 10/10 each**, locally under production settings |

## 2. KI-036: cause and fix

Traced on the real stack with per-request cookie logs and CDP initiator stacks.

- The sign-in hold (FE-2) paused basket **writes** during the code confirmation, not **reads**.
- On the sign-in page the header's live basket part mounts whenever its chunk arrives. Its first read could fall inside the confirmation:
  - **Read reaches the server after the sign-in replaced the guest session:** Django finds no session and answers with an empty `sessionid` (delete cookie). That deletes the new signed-in cookie: the customer is signed out again, and the header shows 0. Confirmed: the `Set-Cookie` value was `""` (an independent reviewer reproduced Django's behaviour).
  - **Read sent just after the sign-in:** it takes the one-time "baskets combined" result before the sign-in form's own read, so the notice is lost.
- **Fix:** basket reads honour the same hold as writes, in every tab (`basket-query.ts`). The sign-in form lets a read already on the network finish (at most 15 s), renews the hold, then sends the code. No retries or waits were added to tests.
- KI-033 (a second tab's header stays a plain link) is a different symptom and is not affected; it stays open.

## 3. Tests run (actual results, final code)

| Check | Result |
|---|---|
| Vitest | **809 passed** (49 files) |
| ESLint, TypeScript, `api:check` | clean |
| Production build + `check:production` | passed; `/`, `/shop`, `/meal-kits` **164.4 kB**; `/basket` 170.8 kB, `/sign-in` 213.8 kB (reported) |
| Over-budget path | a copy with a 150 kB limit fails with "over the 150 kB budget" |
| Playwright, stub backend | 191 passed, 35 skipped, **2 failed**: `visual … shop at 360/768px`, local-only baselines from 2026-12-05 that predate `a5cb72f` (2026-12-12, on `main`, shop count note); not caused by this branch; CI skips them (KI-016). Recorded in KI-037 |
| Real-backend spec, production-settings Django, local | full spec **5 consecutive runs: 10/10 each** (final code); FE-1 alone 15/15 with the fix; the old code failed on run 3 (lost notice) |
| GitHub CI on `f746472` | Frontend CI green (budget measured in CI: 164.4 kB, identical to local); **Real-stack CI 5 runs in a row, real-backend 10 passed each**, no skipped or flaky; Backend CI and Secret scan green |

**New regression tests:**
- **KI-036, 4 tests in `sign-in.test.tsx`:**
  - a reader mounting during the confirmation;
  - a read in flight at submit;
  - another tab's hold;
  - a slow read at submit that must not use up the hold.

  All fail on the code before the fix.
- **`add-button-loading.test.tsx`:** the stepper code is not requested for an item not in the basket; a touch starts it. Both fail on the old code.
- **`add-button-swap.test.tsx`:** keyboard Add with the stepper code delayed 3.6 s. The button stays busy, a second press adds nothing, and focus reaches "+". This fails on the pre-review code.

No real SMS, no secrets; codes and numbers never printed.

## 4. Independent reviews

All four reviewers were read-only and each had its own question.

| Reviewer (agent actually used) | Main findings | Outcome |
|---|---|---|
| Performance (`vercel:performance-optimizer`) | HIGH: budget could be measured on error pages; HIGH: saving holds for an empty basket only; MEDIUM: first tap on touch waits for the change code; prefetch reporting; no page time limit; null-response crash; cleanup on cancel | Fixed: backend/marker checks, 60 s limit, null check, prefetches of any type reported, signal cleanup, 2-decimal failure figure, https port. **For the owner:** basket state and touch trade-off (§6) |
| State / hydration (`feature-dev:code-reviewer`) | Hold can lapse during a slow confirmation; unbounded wait; a failed chunk cached for the page visit; busy state and focus lost on the swap | Fixed (hold renewed; 15 s cap; import not counted; failures retried on next intent; same button kept until the stepper is here) |
| KI-036 test reviewer (`general-purpose`) | Cookie is **deleted**, not replaced (wording); another tab's in-flight read not covered; hold lapse; tests verified to fail on old code | Wording corrected; hold fixed; other-tab residual in KI-037 |
| Accessibility (`general-purpose`, WCAG brief; the `design:accessibility-review` skill is not an agent) | HIGH: focus lost if the stepper code took over 3 s; MEDIUM: a working "Add" shown in the gap; message and focus order | Fixed (same element kept, busy, focus intent renewed at the swap); order residual in KI-037 |

Not used: the Claude Security scan and Graphify (their availability was not checked in this session). Mapping was done with the build output, source search, and CDP initiator stacks on the real stack.

**Security review (author, manual).**
- No new endpoints, packages, settings or secrets.
- The sign-in hold still stores only an expiry time and a random tab id in localStorage, nothing about the customer.
- The KI-036 fix removes a way for a guest request to sign a customer out (session integrity). No basket write path changed.
- CSP, rate limits and production settings are untouched.
- The measurement script and its stub backend run only in CI and locally, never in the app.

## 5. Branch, commits, PR

- **Branch:** `feature/phase-6-frontend-stage-0`.
- **Commits:**
  - `08475f8` (budget metric and stepper on demand);
  - `166742d` (KI-036);
  - the review-fix and docs commits after them.

**PR #16** to `main`: https://github.com/shazzar0137/sokofresh-ecommerce/pull/16

## 6. Outstanding, and decisions for the owner

1. **Which basket state the budget is measured in.** The figure is for a first visit with an empty basket, the plan's baseline state. A returning customer with items in the basket also downloads the stepper with no interaction, which is needed to show the quantities. The owner confirms, or asks for a second measurement with a basket.
2. **First tap on a touch screen.** With an empty basket, the change code now downloads at the first touch, not on idle. On a slow connection the first add is confirmed a little later. The button shows "Adding…" at once.
3. **Headroom:** 0.6 kB below the 165 kB target. The product page (WS-4) and header work will need more splitting.
4. **KI-037** (Low) records the residuals:
   - a read already in flight in another tab at the moment of sign-in;
   - card steppers wait for the header's basket read;
   - "Added" message before focus when the stepper code is slow;
   - stale local shop visual baselines.

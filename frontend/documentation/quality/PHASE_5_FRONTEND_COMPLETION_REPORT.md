# Phase 5 Frontend: Completion Report (Accounts and Basket)

_Branch `feature/phase-5-frontend` (includes `feature/phase-5-backend`). Written 2026-12-07. Plan: `docs/PHASE_5_PLAN.md` §5. Review: `PHASE_5_FRONTEND_REVIEW.md`._

**Status: quality gate passed for development; PR open, not merged.** Not for deployment (see §8).

## 1. What changed

| Plan item | Result |
|---|---|
| F-1 Sign-in (phone → code) | `/sign-in` "Sign in or create an account": Kenyan mobile number (Zod), Cloudflare Turnstile, 6-digit code, countdown and resend, server errors shown on the right field, full page load to a safe return path |
| F-2 Account and sign-out | Header "Account" (plain link until the page is interactive), then a menu with the masked number and Sign out; sign-out clears the basket shown |
| F-3 Add buttons | Product and kit cards: Add, then a − / count / + stepper; blocked with the reason at the stock or 99 limit. **Confirmed-only** (D-071), not optimistic as first planned |
| F-4 Header count and drawer | Live count; drawer with the basket and a link to `/basket` |
| F-5 `/basket` page | Lines with unit price, quantity, Remove; totals and delivery fee from the server; free-delivery progress |
| F-6 Warnings | Price changed (with Review), limited stock, unavailable ("Not counted"), merge result after sign-in, zone no longer served |
| F-7 Zone sync | The chosen delivery area is sent to the basket; a refused area is not resent and the basket's area is shown again |
| F-8 Checkout | "Checkout opens soon…" (no checkout in Phase 5) |
| F-9 / PERF-1 | Catalogue served from the last good cache entry while refreshing (D-073) |
| F-10 Low items | A11Y-3, A11Y-4/API-9, INT-3, INT-5, INT-7 done; API-4 partly; INT-8/FSEC-3 not reproduced (title only) |
| F-11 Account deletion | **Not built**: the owner moved P5-DEL to Phase 7, with orders (D-082) |

Decisions recorded: D-070 (Turnstile CSP on `/sign-in` only), D-071 (confirmed-only writes), D-072 (budget measure and chunk split), D-073 (cache handler), D-074 (review outcome).

## 2. Files

- **New, sign-in:** `src/features/authentication/` (`allauth.ts`, `sign-in-form.tsx`, `turnstile.tsx`, `session-query.ts`, `return-path.ts`, `full-navigation.ts`, `account-button.tsx`, `account-menu.tsx`, `account-panel.tsx`), `src/app/sign-in/page.tsx`.
- **New, basket:** `src/features/cart/` (`basket-query.ts`, `basket-api.ts`, `basket-actions.ts`, `basket-messages.ts`, `run-basket-change.ts`, `basket-control.tsx`, `plain-add-button.tsx`, `line-limits.ts`, `focus-intent.ts`, `notice-store.ts`, `notice-region.tsx`, `merge-notice.ts`, `basket-view.tsx`, `basket-drawer.tsx`, `live-basket-button*.tsx`, `basket-zone-sync.ts`, `checkout-button.tsx`), `src/app/basket/`.
- **New, config:** `src/config/stale-while-revalidate-cache-handler.js`; Turnstile options in `security-headers.ts`, `public-env.ts`, `next.config.ts`; `.env.example`.
- **Changed:** Add button, quantity stepper, basket button, site header, button component, delivery-area store, kit card, mappers, shop results, `src/api/errors.ts`, money and phone helpers.
- **Mocks and tests:** `src/mocks/fixtures/store.ts` (shared basket + allauth simulator), `src/mocks/handlers.ts`, `tests/e2e/support/stub-backend.mjs`; new unit, component and e2e tests (§3).
- **Docs:** FRONTEND_ARCHITECTURE §9–10, SECURITY, TESTING, ACCESSIBILITY, COMPONENTS, DESIGN_TOKENS; CONTRACTS.md "Frontend response (2026-12-06)" with FB-6 to FB-8; plan F-3 amended; CHANGELOG; PROJECT_STATE 00–05.

## 3. Tests run (actual results)

| Check | Result |
|---|---|
| Vitest (unit, component, integration, contract, jsdom axe) | **785 passed** (Stage B round 1) |
| ESLint, TypeScript | clean |
| Production build + `check:production` | passed; first load **169.8 KB** gzip of 170 KB (0.2 KB left) |
| Playwright, full suite against the production build and stub backend (final code) | **193 passed, 35 skipped** (skipped = opt-in real-backend and environment-specific visual tests) |
| Basket browser spec, repeated 3× | 114/114 (commit `047a36c`) |
| Real Django, **production settings** with the CI-only simulated SMS (local, as in Real-stack CI) | **20 passed** (desktop and mobile), 3 runs in a row outside CI and once with CI=1 (Stage B R-10): catalogue, guest basket, sign-in journey (merge, sign-out, no doubling, combine), sign-in hold with a second tab |
| GitHub (commit `411cd9c`, Stage B round 1) | All checks green (Frontend CI, Backend CI, Real-stack CI, Secret scan). **Real-stack CI: real-backend 10 passed, 0 skipped**, including the sign-in journey (FE-1) and the sign-in hold (FE-2) against production-settings Django |

No real SMS was sent; the mocks use a fixed simulated code, and no phone numbers, codes or session values appear in logs or reports.

## 4. Reviews, findings, fixes and re-review

Six independent reviews and two re-reviews (security, architecture, performance by dedicated agent types; accessibility, test quality, UX/contract by general-purpose agents, because no dedicated types exist for those). Results in `PHASE_5_FRONTEND_REVIEW.md`:

- **High fixed:** SEC-1 (open redirect after sign-in).
- **High, closed in Stage A:** ARC-3 / KI-032 (sign-in now tested against production-settings Django in Real-stack CI; FE-1 with backend BE-1).
- All accessibility findings fixed; Medium/Low findings fixed or recorded. Two new tests found and fixed real bugs (QA-6 refused area stayed selected; QA-7 Account menu showed a stale session).
- **Re-reviews:** two fresh agents (§5 of the review report). First: no Critical/High; 2 Medium (RR-1 merge result could be lost by leaving early; RR-2 an old merge result could reappear) and Low items, all fixed. Second (ran the tests itself): confirmed those fixes; 2 Low (RR2-1 a newer area not sent after a refused one; RR2-2 an in-flight read could overwrite a write) fixed with tests.

- **Specialist review round (Phase 5 agent tasking, 2026-12-07):** Archaeologist (no duplicated infrastructure), Frontend Reviewer (1 High FR-1: a failed chunk download could take every page to the error screen; fixed with four chunk-blocking tests), Adversarial Reviewer running the app (1 Medium ADV-F-1: another tab kept the account's basket after sign-out; fixed with cross-tab sync), then two more re-reviews (RR3, RR4) whose findings are fixed. Every new regression test was checked to fail without its fix. New release-gate test at all six agreed widths. Known issue KI-033 (second tab's header count) recorded, Low, pre-existing, cause open.

- **Stage A round (2026-12-08):** backend branch merged in; FE-1 (sign-in tested against production-settings Django in Real-stack CI, closing the ARC-3 / KI-032 gap), FE-2 (sign-in hold in all tabs), FE-3 (contract v0.3.3), FE-4 (privacy notice, D-080); independent re-review with no Critical/High/Medium, SAF-1…SAF-7 fixed. See review report §7.

- **Stage B round 1 (2026-12-09):** backend Stage B merged in (`4b9c99d`); R-6…R-13 and SB-3 fixed with tests (`09a50ee`); independent re-review found 1 Medium (SBR-1: one Escape still did two things in a real browser), fixed with real-browser tests (`c7007d9`); Lows fixed or recorded as KI-035. See review report §8.

## 5. Branch, commits, PR

Branch `feature/phase-5-frontend`, frontend commits `c517445` … (latest pushed). **PR #9**, base `feature/phase-5-backend`; Stage A commits `7b22b4c` (merge of the backend branch), `2119001`, `4e676ab`; Stage B round 1 `4b9c99d` (merge), `09a50ee`, `c7007d9`. **Not merged.**

## 6. Environment variable for deployment

`NEXT_PUBLIC_TURNSTILE_SITE_KEY` — the Turnstile **site** key (public). Without it a production build shows "sign-in unavailable". The **secret** key goes only to the backend (`TURNSTILE_SECRET_KEY`), never to the frontend, GitHub or chat.

## 7. Outstanding

- **Owner (decided 2026-12-07):** P5-DEL in Phase 7 (D-082), privacy notice built (D-080; policy page + ODPC before go-live), product detail page in Phase 6 (D-084). Still open: the JS budget before Phase 6 (O-13).
- **Backend:** FB-6 and FB-8 done (BE-1, BE-4); FB-7 is BE-5, before deployment.
- **Frontend Low:** PERF-4, QA-13 remainder, SEC-4, KI-033 (second tab's header count). KI-028 (b, c) done in Stage A (FE-2).
- **Frontend Low (Stage B):** KI-035 (SWR handler refinements, Account panel alignment).
- **Budget:** 169.8 of 170 KB; Phase 6 needs more splitting or the owner's decision on a new budget (KI-018).
- Carried: KI-007, KI-013, KI-014, KI-015, KI-016, KI-023, KI-027 (deployment).

## 8. Exact next action

1. Architect Stage B round 2 on both heads.
2. Owner merges PR #8; then this branch merges `main` (no force-push) and the real-backend checks are rerun; the Architect confirms PR #9 and the owner merges it (Stage B §14).

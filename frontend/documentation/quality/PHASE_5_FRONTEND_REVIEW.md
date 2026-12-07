# Phase 5 Frontend: Independent Review

_Branch `feature/phase-5-frontend`, reviews run 2026-12-06 against commits up to `4ead25f`; corrections in `13d623f` … `67b17b5`. Completion report: `PHASE_5_FRONTEND_COMPLETION_REPORT.md`._

## 1. How the review was run

Six independent reviewers, each started fresh with the brief, the plan (`docs/PHASE_5_PLAN.md` §5) and a private copy of the branch. None of them wrote the code under review.

| Area | Agent type used | Note |
|---|---|---|
| Security | `code-modernization:security-auditor` | Dedicated security type |
| Architecture | `code-modernization:architecture-critic` | Dedicated architecture type |
| Performance | `vercel:performance-optimizer` | Dedicated performance type; built and measured the app |
| Accessibility | general-purpose | No dedicated accessibility agent type is available; ran axe and keyboard checks in a real browser |
| Test quality | general-purpose | No dedicated QA agent type for this stack; included mutation-style checks (breaking code to see whether tests fail) |
| UX and contract use | general-purpose | Compared screens with the design and the contract (F-21 … F-33) |

**Record keeping:** the reviewers' full written reports were returned in the working conversation and were not saved as files. This report records every finding ID, its severity where one was given, and what was done, with the commit that did it. Full wording of the informational security notes (INFO-1 … INFO-4) was not kept.

## 2. Result

One **High** finding (SEC-1, open redirect) was fixed with tests. One **High** gap (ARC-3, sign-in not tested under production settings in CI) cannot be closed by the frontend alone: it needs backend request FB-6. All accessibility findings were fixed. No Critical findings.

## 3. Findings and what was done

### Security (`13d623f`)

| ID | Severity | Finding | Outcome |
|---|---|---|---|
| SEC-1 | High | Return path after sign-in could leave the site through dot-segments and encoded slashes (checked before URL normalisation) | **Fixed**: checked after normalisation; tests for `/\evil.com`, `/%2F%2F…`, tabs/newlines, dot-segments (`tests/unit/return-path.test.ts`) |
| SEC-2 | — | The phone form could submit before the page was interactive (bypassing the Turnstile step) | **Fixed**: form posts to itself; Send works only once interactive |
| SEC-3 | — | Leaving `/sign-in` by client navigation kept the page's wider CSP for the rest of the visit | **Fixed**: full page load after success; sign-in links are plain links |
| SEC-4 | Low | Case variants of `/sign-in` also get the wider CSP | **Recorded**: those paths answer 404 (SECURITY.md) |
| SEC-5 | — | After sign-out the previous customer's basket stayed in the query cache until refetch | **Fixed**: sign-out resets the basket query |
| INFO-1 … INFO-4 | Info | Informational notes | Recorded; no change |

### Architecture (`ede179f`, `c5b75d2`, `7f9de7e`, `047a36c`)

| ID | Finding | Outcome |
|---|---|---|
| ARC-1 | A failed basket chunk would break the Add button | **Fixed**: falls back to the plain button / basket link; e2e with the chunk blocked |
| ARC-2, ARC-7 | Zone sync could loop or overwrite a newer choice; other-tab changes ignored | **Fixed**: adopt only server changes; refetch on another tab's change; newer choice kept while one is in flight |
| ARC-3 (High) | Sign-in is never exercised against Django with **production** settings in CI | **Open**: needs FB-6 (backend). Opt-in real-Django sign-in test with development settings (`E2E_SMS_LOG`) |
| ARC-4 | The one-time merge warning could be consumed by an earlier request and never shown | **Fixed**: the sign-in page reads the basket and keeps the merge result for the tab before leaving |
| ARC-5 | Documentation of the new structure | **Done** in FRONTEND_ARCHITECTURE.md §9 |
| ARC-6 | Live basket code in the first load | **Fixed** with PERF-2 |
| ARC-8 | One database-backed rate-limit hit on every page view (header count) | **Open**: backend request FB-7 (KI-027/KI-014 related) |
| ARC-9 | Mock merge and warnings differed from the backend | **Fixed**: mock follows `merge_guest_basket`; notice cleared on any answer |
| ARC-10 | Focus intents never expired | **Fixed**: 3 s lifetime |
| ARC-11 | Confirmed-only writes differ from the plan's "optimistic" wording | **Recorded**: D-071; plan F-3 amended |
| ARC-12, ARC-13 | Duplicated change handling | **Fixed**: one helper (`runBasketChange`) |

### Accessibility (`c5b75d2`, `0f9f538`)

A11Y-1 to A11Y-12 all **fixed**: Account panel fits phones and closes on focus leaving (A11Y-1, A11Y-9); message area holds only text in the live region, errors stay until dismissed, Escape, never covers the focused control (A11Y-2, A11Y-6); buttons wrap at 200% text (A11Y-3); stock refusal reason beside "+", kit Swahili names `lang="sw"` (A11Y-4); sign-in focus on every step change and resend, robot-check status, error read once (A11Y-5, A11Y-10); basket region takes focus, total read in words, "Not counted" in words (A11Y-7, A11Y-8, A11Y-11, A11Y-12).

### UX and contract use (`c5b75d2`, `ede179f`)

| ID | Outcome |
|---|---|
| UX-1, UX-2, UX-3, UX-4, UX-7, UX-8, UX-9, UX-10 | **Fixed** (panel layout, one message area, wrapping rows, unavailable lines, sign-in heading "Sign in or create an account", merge wording per case, plain sign-in link before hydration, error wording leads with the reason) |
| API-1, API-2 | **Fixed**: merge result named per case including unmerged items |
| UX-5 | **Documented** (design deviations in DESIGN_TOKENS.md) |
| UX-6 | **Owner decision**: a privacy notice on the sign-in page (what the phone number is used for) needs the owner's wording and ODPC registration |
| UX-11 | **Scope question**: product detail page (FE-07) not built; needs owner/Architect approval |

### Performance (`0f9f538`, `7f9de7e`)

| ID | Outcome |
|---|---|
| PERF-1 | **Fixed**: stale-while-revalidate cache handler (first request after 30 s behind a 1.5 s-slow backend: 1.6 s → 0.07 s) |
| PERF-2, PERF-3, PERF-5, PERF-7 | **Fixed**: plain Add button until interactive; API client loaded with the control; change code preloaded when idle; basket count space reserved |
| PERF-4 | **Recorded**: some code is repeated across later chunks (not first load) |
| PERF-6 | **Documented**: the budget check uses gzip level 9; a real `next start` sends about 170.7 KiB. D-072 defines the measure |

### Test quality (`047a36c`, `67b17b5`)

| ID | Outcome |
|---|---|
| QA-1, QA-2 | **Fixed** (assertions strengthened) |
| QA-3 | **Fixed**: stub backend rotates session and CSRF cookies like Django |
| QA-4 | **Fixed**: Turnstile expiry, widget error, script-load retry |
| QA-5 | **Fixed**: e2e with a blocked stepper chunk |
| QA-6 | **Fixed**: refused zone sent once; browser returns to the basket's zone (this test found a real bug: the refused area stayed selected; fixed in `basket-zone-sync.ts`) |
| QA-7 | **Fixed**: expired session shows "Sign in" (this test found that the menu reused a cached session; it now asks again on opening) |
| QA-8 | **Fixed**: server `invalid_phone`; resend 429 restarts the wait |
| QA-9 | **Fixed**: 99-per-item limit and a rate-limited write |
| QA-10, QA-11, QA-12 | **Fixed**: robot-check refusal then a fresh widget; exact quantities; unique phone numbers per run |
| QA-13 | **Partly fixed**: the mock checks stock before the line limit like the backend; the 50-line limit is not filled for real in a test (fixture too small) |
| INT-8 / FSEC-3 (Phase 4 Low) | **Not reproduced**: only the title "error wording" is recorded in the Phase 4 integration review; new basket and sign-in wording was reviewed under UX-10 |
| API-4 (Phase 4 Low, MSW mock differences) | **Partly**: the new basket and allauth mocks follow the backend's rules and are validated against the contract at runtime; older catalogue mock differences were not re-checked |

## 4. Verification after corrections (commit `67b17b5`; final numbers after the re-reviews: 745 Vitest, 163 Playwright, 169.3 KB)

- Vitest: **732 passed** (43 files); lint and type check clean.
- Production build + `check:production`: first load **169.3 KB** gzip (budget 170).
- Playwright (full suite, stub backend): **163 passed, 25 skipped** (opt-in real-backend and environment-specific visual tests).
- Basket browser spec repeated 3 times at `047a36c`: 114/114.
- GitHub: Frontend CI and Secret scan green on `67b17b5`.

## 5. Re-reviews

**First re-review** (`feature-dev:code-reviewer`, fresh agent, commit `37ecfa0`). It had file reading only, no shell, so it could not run the tests. It confirmed SEC-1 fixed (tried about 25 hostile return paths on paper; none left the site), SEC-2, SEC-3, SEC-5, ARC-1, ARC-2/7, ARC-4, QA-6, QA-7, and the binding rules (no Zustand, no browser basket, no optimistic writes, nothing computed, no checkout, deletion or product page, no phone numbers, codes or tokens logged or stored). New findings, all fixed in `b3a6d7c` with tests:

| ID | Severity | Finding | Fix |
|---|---|---|---|
| RR-1 | Medium | Sign-in set the session before the one-time basket read, so "Continue" appeared and leaving early lost the merge result | "Signing you in…" until it leaves; session set after the read |
| RR-2 | Medium | A kept merge result was never cleared, so it could reappear after a later sign-in or survive sign-out | Cleared at each successful sign-in and at sign-out |
| RR-3, RR-4 | Low | Refused-zone revert ignored a newer choice; choosing the refused zone again left it shown | Revert only if no newer choice; immediate revert on a repeat |
| RR-5 | Low | Basket writes could overlap and an older reply could win | Writes queued in order |
| RR-6 | Low | Message used the requested quantity; a timeout said "not changed" | Server's quantity; "couldn't confirm the change" for timeout/network |
| RR-7 | Low | Six documentation claims wrong (storage of refused zones, slug length, dates, sign-out wording) | Corrected |
| RR-8 | Info | Area slug stays after sign-out (not personal) | No change |
| RR-9 | Info | `/%73ign-in` accepted as a return path | Decoded and lower-cased before the block list |

**Second re-review** (general-purpose agent with a shell, commit `b3a6d7c`): ran Vitest (744 passed), ESLint (clean) and TypeScript (only `PageProps` errors because its copy had not run `next typegen`; the project's `typecheck` script runs it first). Verified RR-1, RR-2, RR-4, RR-5 queue (no stall: errors caught, every request has a timeout), RR-6 and RR-9 (no bypass, no real page wrongly blocked). New findings, fixed with tests:

| ID | Severity | Finding | Fix |
|---|---|---|---|
| RR2-1 | Low | A newer area chosen while a refused one was in flight was never sent (reproduced by the reviewer) | The zone sync runs again when a choice is still waiting; regression test fails without the fix |
| RR2-2 | Low | A basket read in flight could still overwrite a newer write's answer | In-flight reads are cancelled before a write's answer is stored |
| RR2-3, RR2-4 | Info | Two sentences in FRONTEND_ARCHITECTURE.md §9 out of date | Corrected |

No Critical or High findings in either re-review.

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

## 6. Specialist review round (2026-12-07, Phase 5 agent tasking)

Run against `5f1a64b` with the roles from the Phase 5 agent tasking. The shared "Agent Orchestration Charter" document is not in the repository; the roles as given in the tasking were followed.

| Role | Agent | Note |
|---|---|---|
| Project Archaeologist | `feature-dev:code-explorer` | Run after implementation (not before, as the tasking asks): the map was made by the implementer at the start. It had file reading only; the dead-code check it could not do was done by the implementer (no unused source files; Phase 4 "not added" stand-in fully removed) |
| Frontend Reviewer | `feature-dev:code-reviewer` | Read-only; could not run tests |
| Adversarial Reviewer | general-purpose with a shell | Built and ran the app and the stub backend; 148 adversarial browser tests at six widths on desktop and phone projects |
| Accessibility & UX, Test & QA, Performance | — | Covered by the first round (§1–3) and the adversarial run (axe on drawer, `/basket`, both sign-in steps, open Account menu: 0 violations; keyboard-only journeys; 200% text) |

**Archaeologist:** no duplicated basket, sign-in, API or notification infrastructure. Small repeats in `allauth.ts` (helpers and messages copied from `api/errors.ts` and `utils/phone.ts`) were replaced by imports; the separate allauth error type is justified (allauth's own format, 401 as a normal state).

**Frontend Reviewer:**

| ID | Severity | Finding | Fix |
|---|---|---|---|
| FR-1 | High | Lazily loaded parts without a fallback: a failed chunk download could replace every page with the error page (message area in the root layout) or crash on tapping Account or Basket; same for the delivery-area dialog and search suggestions | Fallback for each: plain live region, Sign in link, `/basket` page, short notice, nothing. Four e2e tests block each chunk; each fails without the fix |
| FR-2 | Medium | A failed background refresh replaced the loaded basket with an error | Basket kept with a "couldn't refresh" note and Refresh |
| FR-3 | Medium | Double submit of the code spent two of its tries | One confirmation at a time |
| FR-4 | Medium | A zone send that failed (no connection, 429, 5xx) was treated as refused | Only a 4xx refusal reverts; otherwise kept and retried 3 times |
| FR-5 | Low | Countdown timer ran for ever | Stops at zero |
| FR-6 | Low | Confirm-step 429 said "too many codes requested" | "Too many tries. Please wait N minutes…" |
| FR-7 | Low | Offline basket showed "Loading" for ever | "You're offline" with Try again |
| FR-8 | Low | Held Enter added several; two cards for one item lost an increment | Key repeat ignored; quantity worked out when sent |
| FR-9 | Low | A later success message erased an undismissed error | Error kept, news added after it, until dismissed |
| FR-10 | Low | Session appearing while typing replaced the form | Input kept, note "You are already signed in" |
| FR-11 | Info | Every card re-rendered on any basket change | Each card follows its own line |

**Adversarial Reviewer:** no Critical or High. Never showed a refused change as done; counts agreed across header, drawer and page; no guest/account leak between browser profiles; return paths safe; input kept on every error; layout and axe clean at all six widths and 200% text.

| ID | Severity | Finding | Fix |
|---|---|---|---|
| ADV-F-1 | Medium | After sign-out in one tab, another tab kept showing the account's basket | Tabs told through BroadcastChannel; the other tab drops the basket at once |
| ADV-F-2 | Low | Another tab's header count did not follow a change | Same mechanism |
| ADV-F-3 | Low | Vague wording for a line removed elsewhere and for a refused area | Precise wording |
| ADV-F-4 | Low | Enter then an immediate Tab closed the loading Account menu | Kept open while loading |
| ADV-F-5 | Low | Kit contents toggle 20 px tall | 44 px |
| ADV-F-6 | Info | Price change shown but not announced | Announced with the change |

**Release-gate additions:** a permanent browser test at 360/390/768/1024/1280/1440 px for the open drawer, Account menu, both sign-in steps and `/basket` with an item (no sideways scroll, nothing off screen, stepper buttons ≥ 24 px).

**New known issue:** KI-033 (second tab after sign-in: header count sometimes missing; pre-existing, cause not found).

**Verification after this round (`f1853cf`):** Vitest 757 passed; typecheck and lint clean; build + `check:production` 169.7 KB of 170 KB; Playwright 183 passed, 31 skipped (opt-in); GitHub checks on the PR.

**Re-reviews of this round:**

1. **RR3** (general-purpose agent with a shell, commit `f1853cf`): ran typecheck, lint, Vitest (757 passed), the production build and budget check (169.7 KB) and the basket browser spec (32 passed). Verified FR-1 to FR-11 and ADV-F-1 to F-6; no Critical or High. Findings, all fixed in `2b33f81` with tests:

| ID | Severity | Finding | Fix |
|---|---|---|---|
| RR3-1 | Medium | Retried delivery-area sends announced an error each time and left a stale error merged into later messages | Retried attempts are quiet; only the final outcome is announced; a 429's Retry-After is respected |
| RR3-2 | Low | The sign-in client pulled zod (31.6 KB gzip) into the Account menu's download through one shared message | Message moved to a module without imports |
| RR3-3 | Low | An error came back after a screen-reader-only message; the fallback message area had no Dismiss | Error closed when replaced; Dismiss added (outside the live region) |
| RR3-4 | Low | Retry timer untracked; refetches could send during the pause | One tracked timer, cleared on unmount and on a newer choice |
| RR3-5 | Low | After the retries ran out, a later failure cleared the chosen area at once | Failures counted per choice and reset on success |

2. **RR4** (general-purpose agent, commit `2b33f81`): Vitest 760 passed, lint clean, types clean apart from generated route types not built in its copy. Verified RR3-1 to RR3-5 and no regressions. Findings, fixed with tests:

| ID | Severity | Finding | Fix |
|---|---|---|---|
| RR4-1 | Low | After all retries failed, the header kept the new area while the message said it wasn't changed, and choosing it again did nothing | The basket's area is shown again; not marked refused, so choosing it again sends it |
| RR4-2 | Low | If the sending code itself failed to download on the last try, nothing was said | Announced |
| RR4-3 | Info | Timer reference left set after cleanup | Cleared |

**KI-033 investigation:** in the stuck state the tab is visible, no streamed sections are waiting to be revealed, and bringing the tab to the front does not help, while the live header component reports that it is mounted with the basket. The re-reviewer's animation-frame explanation is therefore ruled out; the cause is still open.

**Final verification:** Vitest 760 passed; typecheck and lint clean; build + `check:production` 169.7 KB of 170 KB; Playwright 183 passed, 31 skipped (opt-in).

## 7. Stage A round (2026-12-08, Architect brief)

The backend branch (Stage A BE-1…BE-4, contract v0.3.3) was merged into the frontend branch (merge commit `7b22b4c`; PROJECT_STATE conflicts resolved by keeping both sides). Then FE-1…FE-4 (commit `2119001`).

**Independent re-review** (general-purpose agent with a shell, commit `2119001`): typecheck, lint, `api:check` clean; Vitest 773 passed; basket browser spec 32 passed; build + budget 169.7 KB; **real-backend spec against production-settings Django with the CI-only simulated SMS: 10 passed, 0 skipped**. No Critical, High or Medium. Findings, all fixed with tests (each new test checked to fail without its fix where it covers new behaviour):

| ID | Severity | Finding | Fix |
|---|---|---|---|
| SAF-1 | Low | The code reader matched the last digits anywhere in a line (the "+2547" prefix or the code itself), so two parallel sign-in tests could read each other's code | Only the masked number at the start of a line is compared; one shared helper; the two sign-in tests run one after the other |
| SAF-2 | Low | A 20 s hold did not cover a slow confirmation plus the basket read after it | The hold is renewed when the confirmation answers |
| SAF-3 | Low | A hold left by a crashed tab could last until a clock set back caught up; one sign-in tab could end another's hold | Values further ahead than one hold are ignored and removed; each tab ends only its own hold |
| SAF-4 | Low | The basket read after a hold retried and waited for "online", holding the queue up to ~48 s | No retries, `networkMode: "always"` |
| SAF-5 | Low | After baskets were combined, a held Remove used the old line id; "+" messages and limits used the old id | A held Remove whose line was combined removes nothing and says so (the line also holds the account's quantity); "+" uses the account line's id throughout |
| SAF-6 | Low | Above the low-stock level a refusal has no number, so "+" stayed enabled with no reason | A refusal is remembered without a number: "Not enough in stock for more" |
| SAF-7 | Info | `/\\host` passed the privacy-policy path check | Refused |

**Final verification (Stage A):** Vitest 779 passed; typecheck, lint, `api:check` clean; build + `check:production` 169.7 KB of 170 KB; Playwright 183 passed, 31 skipped; real-backend against production-settings Django (local, CI-like): 10 passed, no retries. Real-stack CI result on the PR.

## 8. Stage B round 1 (2026-12-09, integration review §10)

`origin/feature/phase-5-backend` (Stage B R-1…R-5) merged in (merge commit `4b9c99d`, no rebase or force-push); the restored "[Phase 5 backend]" CHANGELOG heading kept (R-5). Fixes R-6…R-13 and SB-3: commit `09a50ee`; re-review fixes: `c7007d9`.

| ID | Fix | Test (fails without the fix) |
|---|---|---|
| R-6 (UI-1) | Header wraps (flex-wrap, `order`, search on its own row at large text); Account panel positioned against the header | `responsive.spec.ts`: 200% text at 768/1024/1280, `elementFromPoint` on Account and Basket, no sideways scroll, panel inside the window |
| R-7 (UI-2) | A `zone_unavailable` area matching the browser's choice is cleared quietly and never sent; a zone 422 has its own message | Component test; `basket.spec.ts` "closed area": no `PUT /basket/zone`, correct note, picker asks again |
| R-8 (UI-3) | The area sheet is one scroll area | `responsive.spec.ts`: last area reachable and choosable at 360 px / 200% |
| R-9 (QA-10) | Real-backend sign-in tests throw under `CI` when `E2E_SMS_LOG` is missing | Checked locally: CI=1 without it → fails with the R-9 message |
| R-10 | "Checkout opens soon" scoped to the basket region; the sign-out helper now waits for "You are signed out" and reopens the menu (the old check raced with the panel closing) | Real-backend spec 3× locally outside CI: **20/20 each**; once with CI=1: 20/20 |
| R-11 (QA-6) | (test) | `sign-in.test.tsx`: fake clock, confirm held 18 s, hold still on, then released |
| R-12 (PERF-3) | A failed refresh never replaces a good unexpired entry; retried after 1 s | Unit tests (kept entry, due again after 1.1 s, refreshed entry replaces it, failure stored when nothing good) |
| R-13 (UI-4…7) | Focus kept after hiding the merge note; one Escape per action; "Add whole kit to basket: {name}"; "N different item(s)" counts | Component tests; real-browser Escape tests (below) |
| SB-3 | Reason worded neutrally: "(not in stock, or the basket's limit of 50 different items)" | `phase5-helpers` unit test |

**Local run note:** the backend allows 50 code requests per address per day; repeated local runs reached it ("Too many codes…"). The counters were cleared in the disposable local database; no setting was changed.

**Independent re-review** (general-purpose agent with a shell, disposable worktree on its own ports, commit `09a50ee`): Vitest 784 passed; typecheck, lint clean; `responsive.spec.ts` + `basket.spec.ts` desktop 52 passed; mutation runs for R-6, R-7, R-8, R-11, R-12, UI-4 killed. Findings:

| ID | Severity | Finding | Outcome |
|---|---|---|---|
| SBR-1 | Medium | UI-5 did not work in a real browser: Radix removes the dialog before the message area's `document` listener looks, so one Escape closed the drawer (or Account panel) **and** hid an error; the component test used a static fake dialog | **Fixed** (`c7007d9`): listener on `window`, capture phase (runs before Radix); an open Account panel counts as an overlay. Two real-browser tests (drawer, Account menu) fail with the old listener |
| SBR-2 | Low | Notice-store pending-timer change had no test | **Fixed**: fake-timer test; fails without `clearTimeout` |
| SBR-3 | Low | SWR test could not tell a kept entry from a refreshed one | **Fixed**: refreshed entry has its own body |
| SBR-4 | Low | SWR: a second background refresh can start while `set()` reads the old entry; a tag-staled good entry is not kept on failure; `failedAt` can outlive entries; failures recognised by `expire ≤ 5` | **Recorded KI-035** (extra backend load only, never wrong data) |
| SBR-5 | Low | Account panel is aligned to the header, not the button, at lg/xl | **Recorded KI-035** (visual; stays on screen as R-6 requires) |
| SBR-6 | Nit | Zone 422 message claimed the basket keeps an area it may not have | **Fixed**: "We don't deliver to that area. Please choose another area." The contract describes 422 for `/basket/zone` only as "Invalid request body"; noted for the Backend session (contract not edited here) |
| SBR-7 | Nit | Double blank lines | Fixed |

**Final verification (`c7007d9`):** Vitest **785 passed**; typecheck, lint, `api:check` clean; build + `check:production` **169.8 KB** of 170 KB; Playwright (stub backend) **193 passed, 35 skipped**; real-backend against production-settings Django (local): 3× **20/20** outside CI (R-10), 20/20 with CI=1.

## 9. Integration review §16 addendum (2026-12-10): X-1, X-2

| ID | Fix | Test (fails on the old code) |
|---|---|---|
| X-1 | `api:types` and `api:check` pass `--default-non-nullable=false` (openapi-typescript otherwise makes a field with a default required). Regenerated: one line, `AddLineRequest.quantity?: number` | `tests/unit/api-schema-types.test.ts` (`expectTypeOf`): with the old type `npm run typecheck` fails (TS2344); enforced by `typecheck` in Frontend CI, not by `vitest run` alone |
| X-2 | The mock store's sign-in merge (`createMockStore`, used by MSW and the stub backend) follows `merge_guest_basket` line for line: truly sold out → larger quantity kept; stock used up by the account's other lines → shared line keeps the account's quantity, guest-only line not moved and listed in `items_not_merged`; otherwise `min(total, 99, left)`; `quantity_capped` only when lowered; `name_sw` empty → null | `tests/unit/mock-store-merge.test.ts`, 13 tests: shared products (enough, short, 99 cap), kits and their parts (shared kit, part used by saved lines, kit sold out through a part), guest-only lines (in stock, kit capped, no stock left, line moved earlier in the same merge), truly sold out (shared, guest-only), several saved lines using the stock. **4 fail on the old merge**; the other 9 agree under both rules and guard against regressions |

Commits `bbdd65f`, `4088215`. **Independent check** (general-purpose agent, disposable worktree): no behaviour difference from `merge_guest_basket` for any basket that can occur; expected numbers worked out by hand from the backend code; asked for three more tests (moved-line demand, 99 cap, kit sold out through a part), added. Not covered: a 50-line merge (the fixtures have too few items). Pre-existing nit: the mock treats a product not on sale as having no stock, while the backend reads only the stock level; no fixture hits it.

**Verification (`4088215`):** Vitest **799 passed**; typecheck, lint, `api:check` clean; build + `check:production` 169.8 KB; Playwright (stub backend, at `bbdd65f`, the same merge rule) **193 passed, 35 skipped**.


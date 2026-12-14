# Phase 5 Integration and Release Gate Review (Accounts and Basket)

_Date: 2026-12-09 (round 1) and 2026-12-10 (round 2). Reviewer: Project Architect (Claude). Stage B of the Phase 5 Architect brief. **Round 2 decision: §15.** Round 1 text below is kept as it was. Stage A (audit, owner decisions D-076…D-086, remediation register) is in `docs/reviews/PHASE_5_STAGE_A_COORDINATION.md`._

## 1. Executive summary and decision

**Decision on the current heads: FAIL (remediable). Neither PR should be merged yet.**

No reviewer found a Critical or High defect. Everything else checked out under production settings:
- Sign-in, the guest basket, merge, sign-out, staff refusal, CSRF, basket authorization, the atomic rate limits and the CI-only SMS guard all work.
- 32 of my 33 real-stack checks pass (one fails by design: R-1), and 63/63 smoke checks.
- The suites are green: 918 backend, 779 frontend unit tests.

The FAIL stands for two reasons:
1. **Acceptance criterion 6 (D-064, "capped at available stock") is not met.** A merge can leave a line, or a meal kit sharing the product, asking for more than stock (R-1). The merge notice then says quantities were lowered when they were not. Totals and money stay correct.
2. **The mandatory 200%-text accessibility gate is not met.** At 768–1280 px the search box covers the Account button, so sign-in cannot be reached by pointer (R-6). At 360 px a delivery area cannot be chosen (R-8).

There are also a few Medium defects that are cheap to fix (R-2, R-3, R-7, R-9).

All are confined to one focused remediation round (§10). After it I expect **PASS**, or **CONDITIONAL PASS** with only the owner-accepted deployment items open. Nothing here needs an architecture change.

## 2. Verified branch and PR state

| Item | Value |
|---|---|
| `main` | `12c8883` |
| PR #8 (backend) | `feature/phase-5-backend` @ `b5182c8`, base `main`, clean, 15 commits / 95 files |
| PR #9 (frontend) | `feature/phase-5-frontend` @ `c781320`, base `feature/phase-5-backend`, clean, 26 commits / 113 files |
| Ancestry | Backend 15 ahead / 0 behind `main`; frontend contains the backend through merge commit `7b22b4c` (no force-push, no rebase) |
| Duplication | None. Outside `frontend/`, PR #9 changes only docs, PROJECT_STATE, `CONTRACTS.md` and 3 lines of `real-stack-ci.yml` |
| Local working tree on the owner's PC | **Not checked**: this session has no access to that computer |

## 3. Acceptance criteria checklist

Criteria from brief B3. Evidence: **A** = my real-stack script `b3.py` (production settings, through Next.js, simulated TLS edge, CI simulated SMS, Turnstile test keys); **R** = an independent reviewer; **T** = automated tests.

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Guest basket with products and meal kits | PASS | A; R (ui, adv) |
| 2 | Survives reload; **30 days from last change** (D-078) | PASS | A: cookie Max-Age about 30 days after a write; R adv: an absolute expiry that GET or a failed write does not extend; sign-in returns to 14 days |
| 3 | Add / change / remove | PASS | A; R ui (header, drawer, page and API agree) |
| 4 | First code sign-in creates the account (S-1, D-077; switch on in CI only) | PASS | A (account row created); R sec (off → no account) |
| 5 | Account and guest baskets combine | PASS | A (5+5=10, merge notice once); R adv (20+20 at stock 25 → 25) |
| 6 | Duplicates added and **capped at stock** | **FAIL** | A: account 10 + guest 5 at stock 3 → line 10 (3 counted); R adv: kit overlap gives demand 45 at stock 40; a moved line keeps its full quantity (R-1) |
| 7 | Repeated sign-in does not double | PASS | A; R adv, ui; smoke |
| 8 | Changed price, limited stock (D-079), sold out, unavailable | PASS | A (exact number only at or below low stock; none above); R adv at the boundary ±1; R ui wording |
| 9 | Kit availability checks every item | PASS | A; R adv (kit number only when all parts are low) |
| 10 | Zone, fee and progress from the backend | PASS | A; R ui (API = drawer = page) |
| 11 | Inactive zone gives a warning | PASS (backend) / **defect (frontend)** | A: `zone_unavailable`, no fee. The frontend then sends the zone again and shows a wrong error (R-7) |
| 12 | Sign-out keeps the account basket; the guest starts empty | PASS | A; smoke; R ui |
| 13 | Staff cannot sign in by SMS code | PASS | A (no SMS); R sec (a valid code still refused, logged) |
| 14 | No enumeration by status or body | PASS | A (identical 401 and body for customer, unknown, staff and inactive). **Timing and provider-refusal channels remain:** KI-029 (D-086), SEC-2 |
| 15 | Turnstile pass / fail / missing / timeout | PASS | A (missing → 400); T and R sec (timeout, error, non-JSON, 500, string `"true"`) |
| 16 | Limits at exact boundaries and under parallel load | PASS | A (4th code → 429; basket write → 429); R adv (60/min, 3/10 min, 30/min, 50/day, budget 5 → exactly 5 SMS); R sec (20 parallel → 3) |
| 17 | Concurrent writes from two tabs | PASS | A (10 parallel adds → exactly 11; never above stock); R adv (50-line cap exact; no 500s) |
| 18 | Guest purge; read-only admin | PASS | A (31-day basket deleted, 29-day kept); admin by test `test_staff_can_view_but_not_change_baskets` (passed). My direct admin check was blocked by the admin login guard; R adv purge boundary ±60 s |

## 4. Test commands and results

| Command | Where | Result |
|---|---|---|
| Backend CI `pytest` + PostgreSQL | GitHub, both heads | **918 passed** |
| Frontend CI (lint, types, contract, Vitest, build, budget) | GitHub, `c781320` | Green. Vitest 760 in the CI log; **779** in two reviewers' local runs (45 files). The difference was not investigated (Info) |
| Frontend Playwright + axe (stub backend) | GitHub, `c781320` | 174 passed, 40 skipped (opt-in and visual) |
| Real-stack CI | GitHub, `c781320` | Smoke "All real-stack checks passed"; real-backend **10 passed** (sign-in, merge, sign-out, sign-in hold) |
| `tests/end-to-end/real-stack-smoke.sh` | Architect, production settings | **63 PASS / 0 FAIL** |
| `npx playwright test real-backend` | Architect, production settings | 9 passed, **1 failed twice**: duplicate "Checkout opens soon" text breaks a strict locator (R-10; test fault, passes in CI) |
| `/tmp/me5/b3.py`, `b3b.py` | Architect | 32 PASS + reruns. The remaining FAIL is R-1. Early FAILs were my own script going over the per-number code limit (which shows that limit works) |
| Server logs | Architect | 28 codes sent; **0 codes** and **0 full phone numbers** in the Django and Next.js logs. Outbox file is 0600 |
| `uv run pytest -q` | qa, adv | 918 passed |
| `npx vitest run` | qa, sec | 779 passed |
| 52 mutants | qa | 38 killed, 9 survived (real gaps: R-3, R-4, R-11), 5 equivalent |
| Contract regeneration (`spectacular --validate --fail-on-warn`) | adv | Byte-identical to `openapi.yaml` 0.3.3 (test and production settings) |
| Responses checked against the contract with jsonschema | adv | 0 violations across 200 / 403 / 404 / 409 / 422 / 429 |
| `pip-audit`, `npm audit --omit=dev` | sec | 0 known vulnerabilities |
| Migrations forward from `12c8883`, back to zero and forward again | qa | OK; code-only rollback safe (`db_default`) |

## 5. Real-stack integration evidence

**Environment:**
- Django `config.settings.prod` on :5100, with the Real-stack CI env (my own random secrets, `CI=true`, `CiFileSmsBackend`, Turnstile test keys, sign-up on).
- `next build` + `next start` on :5101.
- Database `p5me`, seeded with the demo catalogue.
- Every call goes through the Next.js rewrite with `X-Forwarded-Proto: https` and the trusted Origin.

**Results:**
- Everything in §3 marked A.
- The ui reviewer ran the full browser journey (Chrome, production settings) at 360, 768 and 1280 px, at 100% and 200% text.
- The perf reviewer traced requests per page view (§9).

## 6. Contract compatibility

- `openapi.yaml` **v0.3.3** is the generated output (byte-identical).
- It matches `SPECTACULAR_SETTINGS.VERSION` and `CONTRACTS.md`. Frontend `api:check` passes.
- No hand-edited types.
- Documentation slips (Low):
  - The PATCH example lists a 409 `quantity_limit` that cannot occur, since above 99 is a 422 (ADV-4).
  - The change-log rows in `CONTRACTS.md` are out of order (QA-12).
- The allauth flow in `CONTRACTS.md` matches the installed behaviour (sec: only `config`, `auth/session`, `auth/code/confirm` and the wrapped code request are reachable; every other route, and its variants, returns 404).

## 7. Agent Activity Register (Stage B)

| Role | Agent actually used | Scope | Ran tests? | Findings | Status |
|---|---|---|---|---|---|
| Architecture and code quality | `feature-dev:code-reviewer` | Both PRs | No (read-only tools) | CR-1 (Low, = R-1), 2 Info | Done |
| Security | `code-modernization:security-auditor` | Backend auth, OTP, SMS, sessions, CSRF, IDOR, frontend security | Yes: 291 + 247 backend, 779 Vitest, live attacks on dev and production settings | SEC-1 (KI-029), SEC-2, SEC-3 (KI-030), **SEC-4 new**, SEC-5, SEC-6…10 | Done |
| Claude Security plugin | **Not run** | — | — | Its scan needs the `Workflow` tool, which this session does not have, and the plugin forbids imitating its pipeline. Substituted by the security-auditor above. **Not reported as a plugin run** | Unavailable |
| Backend/API and adversarial | general-purpose (fresh) | Concurrency, merge, D-078, D-079, contract fidelity, rate limits | Yes: production-settings Django, 918 pytest, contract regenerated | ADV-1 (= R-1), ADV-2…7 | Done |
| Frontend and accessibility | general-purpose (fresh) | Browser journey, warnings, focus, live regions, axe, 360/768/1280 at 100%/200% | Yes: Chrome against production settings | UI-1…3 (Medium), UI-4…7 (Low), 2 Info | Done |
| Performance | `vercel:performance-optimizer` (local only, no Vercel calls) | Budget, lazy loading, request counts, SWR, private-data caching | Yes: builds, wire measurements, proxy fault injection | PERF-1, PERF-2, PERF-3, PERF-4, 2 Info | Done |
| Test quality and release | general-purpose (fresh) | Suites, 52 mutants, migrations, env, CI, docs | Yes | QA-1…QA-12 | Done |
| Integration (Architect) | This session | Real-stack B3 list, logs, CI evidence | Yes | R-1 confirmed, R-10 | Done |

No reviewer wrote the code it reviewed. The implementation sessions have **not yet responded** to these findings: that is the next step (§10).

## 8. Security findings

| ID | Sev. | Finding | Class |
|---|---|---|---|
| SEC-1 | Medium (once live) | Timing reveals staff, inactive and unknown numbers (KI-029) | Before live SMS: D-086, already planned (follow-up PR) |
| SEC-2 | Low | A number the provider refuses gets 503 for a customer and 401 for others | Follow-up PR (with D-086) |
| SEC-3 | Medium (once live) | The daily budget can be used up (KI-030) | Before live SMS: D-085, planned |
| **SEC-4** | Medium (once live) | Anyone can use up a victim's daily code allowance with 10 requests (SMS harassment, plus a lock-out until 03:00 Nairobi) | **New known issue KI-034**; follow-up PR, before live SMS |
| SEC-5 | Low | Turnstile `hostname` and `action` not checked (= BE-7) | Before deployment |
| SEC-7 / PERF-2 / ADV-2 | Medium (deployment) | Behind the rewrite every visitor shares one IP: the 50/day code limit and the 120/min basket-read limit become **site-wide**. Next 16.4 does not add `X-Forwarded-For`, so the edge must set it | **Deployment blocker** with KI-014 and BE-5 |
| ADV-3 | Low | Full phone numbers are kept in rate-limit counter keys for up to 2 days | Follow-up PR: key them by the existing phone hash |
| SEC-9 / QA-2 | Medium | Production does not enforce D-077: nothing stops sign-up being switched on, and no test protects the default | **Before merge** (R-4) |
| SEC-6 / SEC-8 / SEC-10 | Info–Low | Probing for stock (accepted, KI-031); allauth's backstop answers 400 not 429; guest rows grow | Accepted / monitor |

**Verified correct by security testing:**
- Basket IDOR: another visitor's line returns 404.
- Mass assignment is ignored.
- CSRF and Origin are refused on every write variant.
- Cookies are HttpOnly, Secure and SameSite=Lax.
- The session rotates on sign-in.
- Codes are refused on reuse and after 3 wrong tries.
- Staff are refused even with a valid code.
- The CI SMS guard needs all six conditions.
- CSP for Turnstile is limited to `/sign-in`.
- 22 hostile return paths all stayed on the site.
- Browser storage and tab messages carry no personal data.
- No secrets in the code.

## 9. Accessibility and performance

**Accessibility:**
- axe: 0 violations on every page and state at 360, 768 and 1280 px.
- Keyboard journeys, focus moves and live regions are correct (details: ui report).
- Defects:
  - **UI-1** (R-6): at 200% text the header covers Account, so sign-in cannot be reached by pointer at 768–1280 px.
  - **UI-3** (R-8, from Phase 4): at 360 px with 200% text the zone list cannot be scrolled into view.
  - UI-4: focus is lost after hiding the merge note.
  - UI-5: one Escape closes the drawer and also dismisses an error.
  - UI-6, UI-7: wording.

**Performance:**

| Measure | Value |
|---|---|
| Budget check (D-072, gzip level 9 of the initial scripts) | **169.7 KB** |
| Actually sent by `next start` | 174,944 B = **864 B over 170 KB** |
| Plus 6 chunks that load on every page with no interaction | **195.4 KiB** total JS per first view |
| `/basket` | 179.5 KiB |
| `/sign-in` | 217.2 KiB |
| With brotli at the edge | About 147 KiB for the initial set |

- **PERF-1:** the check passes only because of how it measures. This is evidence for owner decision **O-13**: budget size, compression and the measurement method, decided before Phase 6.
- **Correct:**
  - Sign-in, basket and Turnstile code are not in the first load.
  - Opening the basket triggers 0 API calls.
  - The server cache holds only public catalogue reads (0 server calls carry cookies).
  - Basket reads never use the storefront bucket.
  - SWR behaves as claimed when the refresh succeeds.
- **Defect:** one failed refresh replaces the good cached entry with an error (PERF-3, R-12).

## 10. Open defects: remediation round (owner of each fix)

**Must fix before merge:**

| ID | Sources | Sev. | Owner | Required fix | Verify with |
|---|---|---|---|---|---|
| R-1 | ADV-1, CR-1, QA-3, Architect | Medium | Backend | Merge caps each combined or moved line at what stock allows, taking into account the stock used by kits in the same basket. Keep the larger quantity **only when the item is sold out** (limit 0), so the line stays visible and flagged. `quantity_capped` must be true exactly when it lowered something. Correct the docstring | Tests: (a) account 10 + guest 5 at stock 3 → 3; (b) a guest-only line above stock → stock; (c) kit and product overlap never above stock; (d) sold out → line kept, not counted |
| R-2 | QA-1, QA-5 | Medium | Backend | Test that a guest basket changed on day 20 survives a purge on day 45, for add, patch, remove, zone and review | Kills mutants U1–U3, D7 |
| R-3 | QA-4 | Low | Backend | Test that a later session save (e.g. a code request) does not move the absolute expiry | Kills D2 |
| R-4 | QA-2, SEC-9 | Medium | Backend | Production-settings test that `ACCOUNT_SIGNUP_OPEN` is off when unset. In `prod.py`, refuse sign-up on unless the SMS backend is Africa's Talking or the CI simulated backend | Kills A1 |
| R-5 | QA-7, QA-8, QA-9, ADV-4, QA-12 | Low | Backend, then Frontend for the CHANGELOG merge | Document `DJANGO_LOGIN_CODE_LIMIT_IP_DAY`; correct the sign-up comment to D-077 (sample `=false`); restore the `[Phase 5 backend]` CHANGELOG heading and add a Stage A entry; PROJECT_STATE to v0.3.3, D-077, 918 tests, `main` 12c8883; contract PATCH example; order the `CONTRACTS.md` log | Read-through by the Architect |
| R-6 | UI-1 | Medium | Frontend | Header wraps at large text; the Account panel stays on screen | Responsive spec: 200% header test at 768/1024/1280 using `elementFromPoint` |
| R-7 | UI-2 | Medium | Frontend | When the basket carries `zone_unavailable` for the browser's zone, clear it quietly and don't send it again. Give a zone 422 its own message | e2e: close a zone, open /basket → no PUT, correct note |
| R-8 | UI-3 | Medium (from Phase 4) | Frontend | Make the whole zone sheet one scroll area | 360 px / 200% test reaches the last area |
| R-9 | QA-10 | Medium | Frontend | Under CI, the real-backend sign-in tests fail instead of skipping when `E2E_SMS_LOG` is missing | Check in the CI log |
| R-10 | Architect | Low | Frontend | Scope the "Checkout opens soon" locator to the basket region (strict-mode failure outside CI) | Real-backend spec passes 3 times locally |
| R-11 | QA-6 | Low | Frontend | Fake-timer test for renewing the sign-in hold during a slow confirm | Kills F3 |
| R-12 | PERF-3 | Low | Frontend | The SWR handler keeps the last good entry when a refresh fails (within `expire`) | Unit test |
| R-13 | UI-4, UI-5, UI-6, UI-7 | Low | Frontend | Focus after hiding the merge note; Escape handled once; kit button names; merge notice counts | Component tests |

**Before deployment** (recorded in PROJECT_STATE, not merge blockers):
- KI-014 + BE-5/FE-5 + PERF-2/SEC-7/ADV-2: per-visitor IP through the edge, the "has basket" hint, and the guest basket-write limit per session plus a looser per-IP limit.
- BE-6 (BSEC-4); BE-7 (SEC-5); BE-8 (IPv6).
- ADV-6 (purge race).

**Before live SMS** (follow-up PR with P5-MFA, D-081):
- D-085 (SEC-3); D-086 (SEC-1).
- SEC-2.
- **SEC-4 → KI-034.**
- ADV-3.

**Accepted:**
- KI-028(a) (ADV-7; reproduced as documented).
- KI-031 residual (SEC-6).
- KI-033; SEC-8, SEC-10; PERF-4; PERF-6.
- UI-8, UI-9.

**Owner decisions still open:**
- **O-13** JS budget (numbers in §9), before Phase 6.
- **O-4** production SMS budget (Phase 8).

## 11. Migrations and rollback

- New migrations:
  - `accounts` 0006 and 0007: `pending_first_sign_in`, metadata-only on PostgreSQL 11+, with `db_default`.
  - `basket` 0001–0003, including the line-limit trigger.
- Forward, back to zero and forward again all work.
- **Code-only rollback is safe:** `main`'s code runs on the new schema.
- A schema rollback deletes all baskets. Pending accounts become ordinary accounts.
- Order: revert #9 before #8.

## 12. CI and PR review results

- Every check is green on both heads: Backend CI, Frontend CI, Real-stack, Secret scan, audits, Graphify.
- Real-stack now signs in under production settings (KI-032 closed in CI).
- **Risk:** the sign-in tests skip silently if the variable is lost (R-9).
- **Not run:** the official `/code-review` workflow on the PRs. The `feature-dev:code-reviewer` agent was used for the same purpose.
- **Pre-existing:** CI visual baselines are still not committed (KI-016).

## 13. Known limitations and deferred work

Deferred:
- Staff MFA (D-081, follow-up PR).
- Account deletion (D-082, Phase 7).
- Product detail page (D-084, Phase 6).
- The before-deployment and before-live-SMS lists in §10.

Not verifiable here:
- Real Cloudflare and Africa's Talking calls.
- Real devices and screen readers.
- A production WSGI server.
- The owner's local working tree.

## 14. Merge order and remaining owner actions

1. Backend session: fix R-1 … R-5 on `feature/phase-5-backend`, run its re-review, push.
2. Frontend session: **merge** the updated backend branch (no rebase or force-push), fix R-5 (CHANGELOG merge) and R-6 … R-13, run its re-review, push.
3. Architect: Stage B round 2. Re-verify only the changed areas: R-1 on the real stack, 200% text in the browser, CI on the new heads. Then the final decision in this file.
4. Owner: merge PR #8 into `main`.
5. Frontend branch merges `main`; real-backend checks rerun.
6. Architect confirms PR #9.
7. Owner merges PR #9.

Owner decisions: O-13 before Phase 6; O-4 in Phase 8.

## 15. Round 2 (2026-12-10): re-check of the remediation, and final decision

### 15.1 State checked

| Item | Value |
|---|---|
| `main` | `12c8883` |
| PR #8 | `feature/phase-5-backend` @ **`e34650f`** (3 new commits: `b1dbf39` R-1…R-5, `5d8a054` SB-1/SB-2, `e34650f` docs). Clean |
| PR #9 | `feature/phase-5-frontend` @ **`a0c6ccf`**. It merged the backend with merge commit `4b9c99d` (no rebase, no force-push), then added `09a50ee` (R-6…R-13), `c7007d9`, `411cd9c` and `a0c6ccf`. Clean |
| CI on `e34650f` | All green. pytest **940 passed**; Playwright 116 passed / 34 skipped; Real-stack 7 passed; budget 167.8 KB |
| CI on `a0c6ccf` | All green. pytest 940; Playwright **184 passed** / 44 skipped; Real-stack **10 passed** (sign-in, merge, sign-out, hold); budget **169.8 KB** |

### 15.2 Architect re-verification (production settings, through Next.js)

| Check | Result |
|---|---|
| Smoke `real-stack-smoke.sh` | **63 PASS / 0 FAIL** |
| R-1 merge (`/tmp/me5/r1.py`, fresh numbers) | **8/8 PASS**: account 10 + guest 5 at stock 3 → 3, `quantity_capped` 1; a guest-only line above stock moves capped at stock; kit/product overlap both ways stays within stock; sold out → line kept, counted 0 |
| R-10 real-backend Playwright, 3 consecutive runs | **10/10, 10/10, 10/10** |
| Logs | 35 codes sent; 0 codes and 0 full phone numbers in the Django and Next.js logs |
| R-5 docs | CHANGELOG `[Phase 5 backend]` heading restored; KI-034 recorded; `.env.example` complete (sign-up sample `=false`) |

### 15.3 Independent counter-checks (fresh reviewers who wrote none of this code and did none of the earlier reviews)

| Reviewer | Agent | Result |
|---|---|---|
| rb (backend R-1…R-5, SB-1) | general-purpose | **All fixed.** 940 passed; ruff clean; no migrations; contract byte-identical. With the old merge code, 7 of the 11 new tests fail. R-2/R-3 mutants killed. R-4 checked with real `prod.py` imports (sign-up refused unless the backend is Africa's Talking live or CI simulated). |
| rf (frontend R-6…R-13, R-5 CHANGELOG) | general-purpose, real Chrome | **All fixed.** R-6: no header control covered at 768/1024/1280 at 200% text; Account works by mouse. R-7: a closed zone sends no PUT and shows no wrong error; a real 422 gets its own message. R-8: the last area can be reached at 360 px and 200% text. R-9: fails under CI without `E2E_SMS_LOG`. R-10: 10/10 ×4. R-11…R-13: each fix reverted → its test failed. Vitest **785 passed**; axe **0 violations in 18 scans**; no sideways scroll. |

New findings (none Critical, High or Medium):

| ID | Sev. | Finding | Class |
|---|---|---|---|
| RB-1 | Low (borderline Medium) | A kit with one sold-out part moves across at its full quantity. Moved lines keep their older `created_at`, so after that part is restocked the guest kit can take stock the customer's own line was using. Reproduced: the customer's line drops to counted 0, with warnings shown. No money is charged in Phase 5 | **Fix before Phase 6 checkout** (backend): apply the SB-1 check per kit part, or give moved lines `created_at = now`; add a test |
| RB-2 | Low | No test for a moved guest line exactly stock + 1 | With RB-1 |
| RB-3 | Info | A combined line already above stock before the merge stays above it when other lines use the stock; the guest's units are never added | Accepted (the excess existed before the merge; flagged and not counted) |
| RB-4 | Info | CHANGELOG sub-heading levels; older handover lines mention v0.3.1/v0.3.2 | Optional tidy-up |
| RF-1 | Low | At 768 px and 200% text the open Account panel extends 71 px below the window until one scroll | Optional: `max-h` + `overflow-auto` or scroll into view; add a y check |
| RF-2 | Low | The one-Escape guard is protected only by the e2e test (jsdom cannot reproduce it) | Accepted (e2e runs in CI) |
| RF-3 | Info | An equivalent mutant in the SWR handler | None |
| RF-4 | Info | Budget at 169.8 of 170 KB | Owner decision **O-13** |

### 15.4 Final decision

**CONDITIONAL PASS: PR #8 and PR #9 may be merged by the owner.**

- Every Stage B acceptance criterion now passes (criterion 6 fixed and verified on the real stack and by an independent reviewer). The 200%-text gate is met.
- CI is green on both exact heads. No secrets were found. No Critical, High or Medium findings are open.
- Conditions, owner-visible and recorded, none blocking the merge:
  1. RB-1 (with RB-2) fixed **before Phase 6 checkout** charges counted quantities.
  2. **Not deployable:** KI-007 (staff MFA, D-081), KI-014/PERF-2/ADV-2 (client IP and shared limits), KI-013, KI-023, KI-027.
  3. **No live SMS** until D-085, D-086, KI-034 (SEC-4), SEC-2 and ADV-3 are done (follow-up PR).
  4. Owner decisions: **O-13** (JS budget) before Phase 6; O-4 (SMS budget) in Phase 8.

### 15.5 Merge order (owner)

1. On PR #8, choose **"Create a merge commit"**. Do **not** squash: the frontend branch already contains these exact backend commits, and squashing would make GitHub show them twice. Merge into `main`.
2. Open PR #9. If GitHub has not switched its base to `main` automatically (it does when the backend branch is deleted), click **Edit** next to the title and set **base: main**. The PR then shows only frontend changes. Wait for CI on it: Real-stack CI reruns the real-backend checks against the merged backend.
3. When every check is green, merge PR #9 with **"Create a merge commit"**.
4. Phase 6 does not start until: the follow-up backend PR (staff MFA D-081, plus D-085, D-086, KI-034, SEC-2, ADV-3) is planned per D-081; O-13 is decided; and RB-1 is scheduled as Phase 6's first backend task.

## 16. Addendum (2026-12-10): two further findings from an independent review

Raised by the owner's independent review (ChatGPT), from two Graphify review-bot comments (P2) on the PRs. **Round 2 missed both:** it checked code, tests and CI, but not the PR comment threads. Both comments were posted on the exact heads checked, and neither has a reply. No new commits exist: the heads are still PR #8 `e34650f` and PR #9 `a0c6ccf`, so no CI result is reused across commits.

| ID | Where | Verdict | Evidence | Severity | Fix (owner of the change) |
|---|---|---|---|---|---|
| X-1 | `frontend/src/api/schema.d.ts:284` (in both PRs); comment `pull/8#discussion_r4860288039` | **Still present. A correct finding, but the file is not stale.** | Serializer `quantity` default 1; contract: `AddLineRequest` has no `required`, `quantity` has `default: 1`; type: `quantity: number` (required). `npm run api:check` passes, so the file **is** the current generator output. Cause: openapi-typescript 7.13 option `defaultNonNullable` (default true) makes any field with a default required. Regenerating with `--default-non-nullable=false` changes exactly one line (`quantity?: number`), and `npm run typecheck` still passes | Low: the type is stricter than the contract; no runtime defect, since the frontend always sends `quantity` | **Frontend:** add `--default-non-nullable=false` to `api:types` and `api:check` in `package.json`, regenerate, add a type-level test (e.g. Vitest `expectTypeOf`) that `AddLineRequest["quantity"]` accepts `undefined`, and reply on the PR comment |
| X-2 | `frontend/src/mocks/fixtures/store.ts:462-480` (PR #9); comment `pull/9#discussion_r4862492784` | **Still present. A correct finding.** | The mock merge still has the pre-R-1 rule: `Math.max(limit, same.quantity, line.quantity)` when stock is short, so a saved line can be raised past stock when other saved lines have used it; a guest-only line moves even when `limit` is 0 and the product is not sold out. Last changed in `2119001`, before the backend fix (`b1dbf39` / `5d8a054`). Used by MSW and by `tests/e2e/support/stub-backend.mjs` | Low–Medium (test fidelity, not shipped code): frontend tests and stub-backend Playwright run against a merge rule the real backend no longer has | **Frontend:** mirror the backend's `merge_guest_basket` exactly: (1) truly sold out → keep the larger quantity; (2) stock left after other lines is 0 → combined line keeps the saved quantity, and a guest-only line is not moved but listed in `items_not_merged`; (3) otherwise `min(total, 99, limit)`, with a guest-only line capped at `limit`; `quantity_capped` only when lowered. Add tests: shared products, kits and their parts, guest-only lines, truly sold out, several saved lines using the stock. Reply on the PR comment |

**Decision update (replaces §15.4 for PR #9):**
- **PR #8: PASS.** Its only link to X-1 is the generated file, which is correct for the current generator setting; the fix belongs to the frontend's script and lands with PR #9.
- **PR #9: HOLD** until X-1 and X-2 are fixed on a new head with all CI green, and the Architect has checked that head. That check is limited to: the diff, the new tests failing against the old code, CI, and the stub-backend Playwright suite.
- **PR #10: merge after PR #9.** It will be updated with the result.
- **Unchanged:** R-1…R-13 (round 2 results stand; no code changed since); RB-1/RB-2 (before Phase 6 checkout, a separate issue from X-2); O-13 (owner, before Phase 6, not raised to make the check pass); every deployment and live-SMS restriction in §15.4; O-4 (Phase 8).

## 17. Re-check of X-1 and X-2 (2026-12-12), and final decision

| Item | Evidence |
|---|---|
| State | `main` `12c8883`; PR #8 unchanged at `e34650f`; PR #9 at **`5e0f9f8`**, which descends from `a0c6ccf` (no force-push), still contains the backend, and adds `bbdd65f`, `4088215` and `5e0f9f8` (docs). All mergeable (clean) |
| CI on `5e0f9f8` | All 8 checks green: Frontend (lint, types, contract, Vitest, build, budget **169.8 KB**), stub-backend Playwright + axe **184 passed** / 44 skipped, Real-stack real-backend **10 passed** / 0 skipped, pytest, gitleaks, audits |
| X-1 | `api:types` and `api:check` now pass `--default-non-nullable=false`. `schema.d.ts` changes only `quantity?: number`. `api:check` passes (the file is generated). With the old type, `npm run typecheck` fails on the new `api-schema-types.test.ts` (2 errors), so the regression is guarded by the type check that Frontend CI runs. **Fixed** |
| X-2 | The mock merge now has the three branches of the backend's `merge_guest_basket`: sold out in the shop, used up by other lines, otherwise `min(total, 99, left)`. A guest-only line with no stock left is listed in `items_not_merged`. Architect run: Vitest **799 passed**; with the old `store.ts`, **4 of the 13 new merge tests fail**, and the other 9 pin behaviour that both versions share. **Fixed.** Known gap: no mock test for a merge hitting the 50-line cap (the backend has one) |
| PR comments | Replies by the frontend session posted on both threads |

**Final decision:**
- **PR #8: PASS.**
- **PR #9: PASS** (CONDITIONAL, with the §15.4 conditions unchanged).
- **PR #10: merge after #9.**
- Unchanged:
  - R-1…R-13 (round 2 results stand).
  - **RB-1/RB-2** before Phase 6 checkout.
  - **O-13** before Phase 6.
  - No deployment until KI-007/D-081, KI-014/PERF-2/ADV-2, KI-013, KI-023 and KI-027 are done.
  - No live SMS until D-085, D-086, KI-034/SEC-4, SEC-2 and ADV-3 are done.
  - O-4 in Phase 8.

## 18. Three further review-bot findings, a Django security release, and the final heads (2026-12-12)

The owner's independent review found three more Graphify review-bot comments that §16 and §17 did not address. They were posted 5–8 December, and I missed them because I checked only the two threads I was told about. **From now on, every open thread on the PRs is checked before a decision.** On 2026-12-12 all 5 threads on PR #8 and PR #9 have a reply, and PR #10 has none.

| ID | PR | Finding | Verdict | Action |
|---|---|---|---|---|
| Y-1 | #8 | `basket/services.py`: guest lines that cannot be merged are named, then deleted with the guest basket, and their quantities are lost | **Valid observation; acceptable for Phase 5, no code change.** It happens only when the account basket is full (50 lines), or when no stock is left after the account's own lines. Keeping the leftovers would mean a second basket (against D-064) and would break the "repeat sign-in never doubles" guarantee, which relies on deleting the guest basket. Every lost item is named to the customer. The independent reviewer r18 agrees | **Owner decision O-14** (new): add `quantity` to `NotMergedItem`, an additive contract change, so the notice says "3 × Tomatoes". Recommended before go-live (Phase 6 or 7). Reply posted on the thread |
| Y-2 | #8 | `store/serializers.py`: `has_demo_data` counted demo records nobody can see (a product in a hidden category; a kit that is empty or contains a hidden product) | **Valid; fixed in `0a83b66`.** Now uses the same selectors as `/products`, `/meal-kits` and `/delivery-zones`. 3 new tests fail on the old code. r18 compared the flag with the public lists in 8 states: always equal. Contract byte-identical. Still 3 `EXISTS` queries per request | Reply posted |
| Y-3 | #9 | `shop-results.tsx`: the total subtracted only the current page's dropped records, so it changed from page to page | **Valid; fixed in `a5cb72f`.** The total is now the server's `count`, and a page with dropped records says so. 2 tests fail on the old code | Reply posted |
| Y-4 | #9 | No mock test for a merge at the 50-line limit | **Added** in `a5cb72f`. It fails if the limit is removed or set to 51. r18 found that the backend had no test of the same scenario (R18-1), so one was added in `b730a88`. Order is deterministic (`BasketLine` Meta ordering `created_at, id`; R18-2 is not an issue) | — |
| Z-1 | #8 (affects `main` too) | **Django 6.1.4 security release** (2026-12-02): 7 CVEs, two High, including SQL injection in the `range` and `in` lookups (CVE-2026-132092). pip-audit started failing on 2026-12-12 | **Fixed in `56eb8d9`.** Patch release of the approved dependency; minimum raised to `>=6.1.4`; only Django changed in `uv.lock` (hashes checked against PyPI by r18); 943 passed; pip-audit clean | — |

**Independent check of these changes:** r18 (general-purpose; it did not write them) found no Critical, High or Medium issues. Backend 943 passed; Vitest 801 passed; lint and typecheck clean; contract unchanged. Its Low finding R18-1 was fixed (`b730a88`, `bfc4e5c`). R18-3 (place the dropped-records note next to the count) is optional and recorded.

**Final heads and CI (fresh runs on these exact commits; nothing reused):**

| PR | Head | CI |
|---|---|---|
| #8 | **`b730a88`** (`0a83b66` Y-2, `56eb8d9` Z-1, `b730a88` R18-1), base `main` `12c8883`, clean | All green: pytest **944**, pip-audit and npm audit clean, Playwright 116 passed, Real-stack 7 passed, budget 167.8 KB, gitleaks |
| #9 | **`bfc4e5c`** (merges the backend through `0d4532d`, `3864bb3` and `e40cbae`, no rebase or force-push; `a5cb72f` Y-3/Y-4; `bfc4e5c` test title), clean | All green: pytest 944, Vitest 801 (Architect and r18 runs), Playwright **184 passed** / 44 skipped, Real-stack real-backend **10 passed**, budget **169.8 KB**, audits clean, gitleaks |
| #10 | docs only | Shows "blocked" because pip-audit runs against `main`, which still has Django 6.1.3. Clears once PR #8 is merged and this branch is updated from `main` |

**Final decision:**
- **PR #8: PASS.**
- **PR #9: PASS** (CONDITIONAL; the §15.4 conditions are unchanged).
- **PR #10: merge after #9**, once its CI is rerun on the updated `main`.

**Unchanged:**
- R-1…R-13, X-1 and X-2 (no change affects them; the suites pass on the new heads).
- RB-1/RB-2 before Phase 6 checkout.
- O-13 before Phase 6; **O-14 new** (quantity in the not-merged notice, before go-live).
- Staff MFA (D-081) before Phase 6.
- No deployment until KI-007, KI-014/PERF-2/ADV-2, KI-013, KI-023 and KI-027 are done.
- No live SMS until D-085, D-086, KI-034/SEC-4, SEC-2 and ADV-3 are done.
- O-4 in Phase 8.

## 19. Merge record (2026-12-14)

| Event | Result |
|---|---|
| PR #8 merged into `main` (11:37 UTC) | `main` = `0136a3a`: backend `b730a88`, including Django 6.1.4 |
| PR #9 merged (11:39 UTC) | Merged into **`feature/phase-5-backend`** (`9fb09c6`), because its base had not been changed to `main` (step 2 of §15.5). The frontend therefore **did not reach `main`** |
| Correction | **PR #11** opened from `feature/phase-5-frontend` (the reviewed head **`bfc4e5c`**, no new code) to `main`. Merge it with a merge commit once its fresh CI is green |
| PR #10 (this document) | The audit failed because this branch was created before Django 6.1.4 reached `main`. Updated by merging `main` (no rebase), so its pip-audit runs on 6.1.4. Merge it after PR #11 |

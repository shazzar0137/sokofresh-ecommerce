# Phase 5 Stage A: Architect audit, decisions and remediation register

_Date: 2026-12-07. Author: Project Architect (Claude). Stage A of the Phase 5 Architect brief. Evidence: GitHub API, branch contents and CI job logs on the exact PR heads. The owner's local working tree (`C:\Users\danie\OneDrive\Documents\sokofresh-ecommerce`) **could not be checked**, because this session has no access to that computer. Uncommitted local work on the owner's PC is therefore not verified._

## 1. Verified GitHub and PR state

| Item | Verified value |
|---|---|
| `main` | `12c8883` (Phase 4 + Phase 5 plan, PR #7) |
| Backend branch / PR | `feature/phase-5-backend` @ `633332f`, **PR #8** open, base `main`, mergeable (clean), 13 commits, 94 files |
| Frontend branch / PR | `feature/phase-5-frontend` @ `777ea13`, **PR #9** open, base `feature/phase-5-backend`, mergeable (clean), 22 commits, 111 files |
| Ancestry | Backend 13 ahead / 0 behind `main`; Frontend 22 ahead / 0 behind Backend; Backend head is an ancestor of the Frontend head |
| Duplication between PRs | None. Outside `frontend/`, PR #9 changes only docs, PROJECT_STATE, `CONTRACTS.md` (FB-6…FB-8 requests) and 3 lines of `real-stack-ci.yml`. No backend files |
| Contract | `shared/contracts/openapi.yaml` **v0.3.2** on both heads, byte-identical. The backend report says it matches the drf-spectacular output; frontend `api:check` passes in CI |
| Secrets | gitleaks green on both heads. A manual scan of the diff found only Cloudflare's **public test keys** and clearly fake placeholders. No Africa's Talking key in any file |
| CI on `633332f` | All green: Backend CI (pytest **886 passed**), Frontend CI (Vitest 584, Playwright 116 passed / 34 skipped), Real-stack (smoke 42 PASS, real-backend 7 passed), Secret scan, audits |
| CI on `777ea13` | All green: pytest **886 passed**, Vitest **760 passed**, Playwright **174 passed / 40 skipped**, budget **169.7 KB of 170 KB** on `/`, `/shop`, `/meal-kits`, Real-stack smoke 42 PASS, real-backend **8 passed / 1 skipped** |
| The 1 skipped real-backend test | `real-backend.spec.ts:161` "sign-in with the real API: guest basket combined into the account basket". **The Phase 5 exit criterion "basket survives sign-in" is never run against the real stack in CI** (KI-032) |

Report vs evidence differences:
- The brief's figures (745 Vitest, 163 Playwright, 169.3 KB) are from an older commit. The final commit has 760 / 174 in CI and 183 locally (environment-specific skips) and 169.7 KB. Only **0.3 KB** of the JS budget is left.
- The backend report's "CI green on `8982f2a`, later commits see PR" is confirmed green on `633332f`.

## 2. Implementation and review assessment

**Built as planned:**
- Backend: B-1…B-12, except BSEC-4.
- Frontend: F-1…F-10. F-3 was changed to confirmed-only writes (D-071, a sound choice: the server decides). F-11 was not built (no approval).
- P5-MFA and P5-DEL were **not built**, correctly, since the owner had not confirmed them.

**Reviews:**
- Backend: 7 roles.
- Frontend: 6 reviews, then a specialist round, plus 4 re-review rounds.
- The Claude Security plugin **could not run** in either session (it needs the Workflow tool); `code-modernization:security-auditor` stood in, and this is disclosed.
- `feature-dev:code-reviewer` could only read files, so it could not run tests. Both sessions disclosed this.

**Archaeology / reuse:**
- In **both** sessions the Project Archaeologist ran **after** implementation. The reuse map was written by the implementer before coding, so this is **not** an independent pre-implementation reuse assessment. It is recorded as a process gap, not a defect.
- What the post-hoc checks found:
  - No duplicated basket, auth, API or notification infrastructure.
  - Small repeats, now fixed (frontend `allauth.ts` helpers).
  - Justified custom code: allauth has no single-step "sign in or create" (S-1); there is no Turnstile or basket library that fits; the Turnstile loader is about 1 KB.
  - Recorded duplication: client IP derived twice (ARCH-4); CSRF mapping and fee logic to move in Phase 6 (ARCH-7).
  - No new runtime dependencies in either PR.

**Verified in code by the Architect (2026-12-07):**

| Item | Finding |
|---|---|
| Guest basket lifetime | **Inconsistent.** The session cookie lasts 14 days (`SESSION_COOKIE_AGE`). Basket writes after the first one do not refresh the session (`services.py` sets the token only on the first write; `SESSION_SAVE_EVERY_REQUEST` is not set). Meanwhile `purge_guest_baskets` waits 30 idle days. Result: an **actively used** guest basket disappears 14 days after it was **created**, and the purge job never matters. |
| Inactive zone | The response ignores the zone and warns (`zone_unavailable`), but `basket.zone` stays in the database. The plan said "cleared with a warning". If staff re-activate the zone, it silently comes back. **Architect decision: accepted as is** (harmless, reversible, the warning is shown). The documentation should say "ignored with a warning". |
| No zone selected | No fee and no free-delivery progress; the frontend asks the customer to choose an area. As designed. |
| KI-028 write hold | **Not implemented** in the frontend. The backend handover asked for it. |
| FB-6 / FB-7 / FB-8 | Requested by the frontend on 2026-12-06. The backend branch has **no commits since 2026-12-05**, so none is answered. |
| S-1 | Implemented. `DJANGO_ACCOUNT_SIGNUP_OPEN` defaults to **off**; it is on in dev and tests. Note: ADR-0011 item 5 (approved 2026-11-26) already says the code "signs in or creates the account", so S-1 implements an approved decision. |

## 3. Owner decision register

| # | Decision | Evidence | Architect recommendation (not approval) | Consequence | Needed before |
|---|---|---|---|---|---|
| O-1 | **S-0** contract arrangement: basket in generated OpenAPI; allauth flow in CONTRACTS.md, pinned by tests | v0.3.2 identical on both branches; frontend built and tested against it | **Accept** | None; matches ADR-0004/0011 | Merge of PR #8 |
| O-2 | **S-1** first code creates the account | ADR-0011 item 5 already approved this. With sign-up off, timing reveals which numbers are customers (ADV-12) | **Approve.** Keep the production switch off until live SMS is approved (KI-029/030), then turn it on | Off = no new customers can sign in. On = the approved behaviour | Merge (approve); go-live (switch on) |
| O-3 | **Guest basket lifetime** | 14-day cookie, not refreshed, vs 30-day purge (§2) | **30 days since the last basket change**: the session refreshes on every basket write, and cookie age and purge both use 30 days | Baskets in active use are not lost; the purge job becomes meaningful | Merge (backend fix BE-2) |
| O-4 | **Production `SMS_DAILY_BUDGET`** | Default 500, Nairobi day | **Decide in Phase 8** with the real Africa's Talking price and sender ID; keep 500 as the coded default | No effect until live SMS | Live SMS |
| O-5 | **KI-029** staff and inactive-number timing oracle | Measured 12–74 ms vs ~340 ms (ADV-3, ADV-12) | Choose before live SMS. Options: (a) send a no-code notice SMS (backend's proposal; costs SMS and may alarm staff); (b) a fixed minimum response time (free; leaks only when Africa's Talking is unusually slow). **Recommended: (b)**, with (a) if staff agree | No effect while SMS is off | Live SMS |
| O-6 | **KI-030** budget exhaustion blocks sign-in | Per-address share 50/day exists | **Approve the reserve for returning customers** (e.g. 30% of the budget usable only by numbers with a verified account) | No effect while SMS is off | Live SMS |
| O-7 | **KI-031** exact stock in basket answers | `max_quantity` and `available_quantity` show exact free stock below 99, while the catalogue shows an exact number only when stock is low (D-056) | **Cap**: show the exact number only at or below the product's low-stock number, otherwise the 99 cap. Matches the catalogue rule | Small backend change plus contract wording (v0.3.3); frontend messages adjust | Merge |
| O-8 | **P5-MFA** staff MFA | Not built; KI-007 blocks any deployment | **Separate small backend PR after PR #8**, before Phase 6 starts (keeps PR #8 reviewable) | Deployment stays blocked until done | Deployment |
| O-9 | **P5-DEL** account deletion request | Not built; FR-43 "Must" | **Defer to Phase 7**, once orders and payments exist, so deletion handles order records and retention rules in one design | No deletion route until then; must exist before go-live | Go-live |
| O-10 | **D-056** Phase 4 backend choices (ADR-0014 items 22–34) | Still "Proposed" | **Confirm.** All implemented, reviewed in Phase 4 and reversible | Clears an old open item | Any time |
| O-11 | **UX-6** privacy notice on sign-in | Kenya Data Protection Act: people must be told why data is collected at the time it is collected | **Add a short notice now**, with your wording or the draft in §6, and a full privacy policy plus ODPC registration before go-live | Without it, sign-in collects phone numbers with no notice | Merge (recommended) |
| O-12 | **UX-11** product detail page | Not in the Phase 5 plan | **Out of Phase 5**; add to Phase 6 frontend | None for Phase 5 | Phase 6 |
| O-13 | **JS budget** for Phase 6 | 169.7 of 170 KB; a real server sends about 170.7 KiB (PERF-6) | Decide **before Phase 6**: raise to 180 KB with measurements, or require more code splitting | Phase 6 cannot add client code otherwise | Phase 6 |

### Owner answers (2026-12-07, in this Architect session)

| Decision | Owner answer | Record as |
|---|---|---|
| O-1 S-0 | **Approved** (contract layout as built) | D-076 |
| O-2 S-1 | **Approved; production switch stays off until live SMS is approved** | D-077 (supersedes "Proposed" in D-067) |
| O-3 guest lifetime | **30 days since the last basket change** (cookie and purge aligned) | D-078 |
| O-7 KI-031 | **Exact quantity only when at or below low stock** (the catalogue rule) | D-079 |
| O-11 UX-6 | **Use the Architect's draft privacy notice** (§6); full policy and ODPC before go-live | D-080 |
| O-8 P5-MFA | **Small separate backend PR after PR #8, before Phase 6** | D-081 |
| O-9 P5-DEL | **Phase 7, with orders** (before go-live) | D-082 |
| O-10 D-056 | **Confirmed** | D-083 |
| O-12 UX-11 | **Product detail page in Phase 6** | D-084 |
| O-6 KI-030 | **Approved: reserve part of the daily SMS budget for numbers with a verified account** | D-085 |
| O-5 KI-029 | **Approved: fixed minimum response time for code requests** | D-086 |
| O-4 SMS budget | Not answered. Stays 500 by default; decide in Phase 8 with real prices | Pending |
| O-13 JS budget | Not answered. Needed before Phase 6 | Pending |

D-085 and D-086 are built in the same follow-up backend PR as P5-MFA (D-081), before Phase 6. Both must exist before live SMS.

## 4. Remediation register

Classes: **M** = must fix before merge; **D** = must fix before deployment; **A** = accepted or deferred (reason given); **O** = owner decision required.

### Backend (Backend session, branch `feature/phase-5-backend`)

| ID | Source | Sev. / conf. | Files | Evidence | Required fix | Class | Depends on | Verify with |
|---|---|---|---|---|---|---|---|---|
| BE-1 | FB-6 / ARC-3 / KI-032 | **High** / High | `apps/notifications/sms.py`, `config/settings/prod.py`, `tests/end-to-end/real-stack-smoke.sh`, `.github/workflows/real-stack-ci.yml` | CI log: real-backend sign-in test skipped | A **CI-only** simulated SMS backend (e.g. writes the code to a file in the job's temp folder). Production must refuse it unless an explicit CI flag is set, and must refuse that flag when Africa's Talking or real Turnstile keys are set (same pattern as `DJANGO_ALLOW_TURNSTILE_TEST_KEYS`). The smoke script signs in under production settings and checks merge and sign-out | **M** | — | Tests for the guard refusals; smoke in Real-stack CI shows code request → confirm → session → basket merged |
| BE-2 | O-3 | Medium / High | `apps/basket/services.py`, `config/settings/base.py` | §2 | Per the owner's lifetime decision: refresh session expiry on every basket write; one setting drives both cookie age and purge | **M** (D-078: 30 days since last change) | — | time-machine or expiry tests: an active basket survives past 14 days; an idle one is purged |
| BE-3 | O-7 / KI-031 (**approved D-079**) | Low / High | `apps/basket/services.py`, `serializers.py`, contract | SEC-P5-4 | Exact quantity only at or below the product's low-stock number; otherwise only the 99 cap and a reason without a number; contract v0.3.3 wording | **M** | O-7 | Boundary tests at the low-stock number ±1 |
| BE-4 | FB-8 / ADV-10 | Low / High | `serializers.py`, contract | CONTRACTS FB-8 | Add `name` to `items_not_merged` (bundled into v0.3.3 with BE-3) | **M** (cheap; one contract bump) | — | Schema test; frontend shows the real name |
| BE-5 | FB-7 / ARC-8 | Medium / Medium | `apps/basket/views.py` | One atomic rate-limit row write per page view (header count) | Set a non-HttpOnly, data-free "has basket" hint cookie on the first write, cleared when the basket is emptied or deleted, so the frontend skips the read when there is no basket. **Deploy together with KI-014** (per-visitor IP through the rewrite) | **D** | KI-014 | Test that the cookie is set and cleared; frontend skips the read |
| BE-6 | BSEC-4 | Low / High | `apps/accounts/roles.py` | Phase 4 review | Record removed permissions so a sync does not re-grant them | **D** | — | Unit test |
| BE-7 | ARCH-5 | Low / Medium | `apps/accounts/turnstile.py` | Hostname and action not checked | Check `hostname` (and `action`) in the siteverify answer | **D** | Real site hostname | respx tests |
| BE-8 | ARCH-3, ARCH-4 | Low / Medium | client IP code | IPv6 /64 rotation; IP worked out twice | One `client_ip()` helper with /64 for IPv6 | **D** (with KI-014) | KI-014 | Unit tests |
| BE-9 | QA-2, QA-7, QA-10 | Low / High | tests | Pending in the report | Deterministic signed-in race test; window-reset tests (time-machine, ADR-0010); parallel per-IP test; autouse `respx` network guard (no new dependency) | **A** → Phase 8 hardening (current tests plus two reviews cover the locks) | — | — |
| BE-10 | KI-029, KI-030 (approved D-086, D-085) | Medium / High | sign-in code request | ADV-3/12, SEC-P5-3 | Fixed minimum response time; reserve for verified accounts | Follow-up PR with P5-MFA (D-081), before Phase 6; required before live SMS | — | Timing test with a stubbed delay; reserve tests |
| BE-11 | ARCH-1 | Medium / Medium | admin login limits | allauth cache limiter | Re-measure under parallel load | **A** → Phase 8 (admin only, 2 staff) | — | — |
| BE-12 | Docs | Low | `CONTRACTS.md`, plan | Inactive zone kept in the database | State "ignored with a warning" (Architect decision, §2) | **M** (docs only) | — | — |

### Frontend (Frontend session, branch `feature/phase-5-frontend`)

| ID | Source | Sev. / conf. | Files | Required fix | Class | Depends on | Verify with |
|---|---|---|---|---|---|---|---|
| FE-1 | KI-032 / ARC-3 | **High** | `tests/e2e/real-backend.spec.ts`, `real-stack-ci.yml` | Run the sign-in + merge test in Real-stack CI under production settings with the BE-1 backend; also cover repeated sign-in (no doubling) and sign-out (account basket kept, guest empty) | **M** | BE-1 | CI log: test **passed**, not skipped |
| FE-2 | KI-028 (b, c) / ADV-4, ADV-8 | Low–Medium / High | `src/features/cart/`, `authentication/` | While a sign-in confirm is in flight, hold basket writes in all tabs (the BroadcastChannel already exists), then refetch. Stops a stale-cookie write signing the customer out | **M** (cheap; backend handover asked for it) | — | e2e: second tab adds during sign-in; the item survives and the customer stays signed in |
| FE-3 | BE-3/BE-4 | Low | `src/api/schema*`, merge notice, limit messages | Regenerate types for v0.3.3; show real names for unmerged items; limit message without an exact number above low stock | **M** | BE-3, BE-4 | Contract test + component tests |
| FE-4 | O-11 / UX-6 | Medium (privacy) | `src/app/sign-in` | Short privacy notice using the §6 draft (D-080) | **M** | — | Component + axe test |
| FE-5 | BE-5 | Medium | basket count | Skip `GET /basket` when the hint cookie is absent | **D** | BE-5 | e2e request count |
| FE-6 | KI-033 | Low | header count in a second tab | Cause open | **A** (count shown everywhere else; not a data error) | — | — |
| FE-7 | QA-13 | Low | — | The 50-line limit is enforced and tested in the backend (trigger + API tests); the frontend maps the error code | **A** | — | — |
| FE-8 | SEC-4 | Low | — | Case variants answer 404; the wider CSP on a 404 page has no effect | **A** | — | — |
| FE-9 | PERF-4 | Low | later chunks | Not first-load; measured impact small | **A** | — | — |
| FE-10 | API-4 | Low | catalogue MSW mocks | Re-check catalogue mocks against the contract in Phase 6 | **A** → Phase 6 | — | — |
| FE-11 | O-13 / PERF-6 | Medium | budget | Owner decision before Phase 6 | **O** | O-13 | — |

## 5. Cross-workstream dependencies and order

1. **Owner answers**: received 2026-12-07 (§3). Still open: O-4 (Phase 8) and O-13 (before Phase 6).
2. **Backend** (one round on `feature/phase-5-backend`): BE-1 → BE-2 → BE-3 + BE-4 (one contract bump, v0.3.3, announced in CONTRACTS.md) → BE-12; then its own re-review; push.
3. **Frontend** merges the updated backend branch into `feature/phase-5-frontend` (a merge, **no force-push, no rebase**). Then FE-1, FE-2, FE-3, FE-4, its own re-review, push.
4. **Architect Stage B** on both heads: contract and type check, real-stack run under production settings (B3 list), independent reviews (B4), final report.
5. **Merge order (owner only):**
   1. PR #8 into `main`.
   2. The frontend branch merges `main` (no force-push).
   3. Real-backend checks rerun.
   4. PR #9 base changed to `main` (or merged after #8, according to GitHub's view).
   5. PR #9 merged.

The Backend and Frontend sessions must not edit the same files. `PROJECT_STATE` and `CHANGELOG.md`: the Backend session writes first and the Frontend session merges after it. Contract changes go only through the Backend session.

## 6. Draft privacy notice for the sign-in page (O-11; owner to approve)

> We use your phone number to send your sign-in code and to identify your account and basket. We don't share it with anyone except our SMS provider, which delivers the code. See our privacy policy for how long we keep your data and how to ask us to delete it.

The link to the privacy policy is a placeholder until the policy exists. It is required before go-live, together with ODPC registration.

## 7. Agent Activity Register (Stage A)

| Role | Agent / plugin actually used | Scope | Findings | Status |
|---|---|---|---|---|
| Owner decisions | Owner via this session's question cards | O-1…O-13 | 11 answered, 2 pending | Recorded §3 |
| Architect audit | This session (Claude, Project Architect); no subagents | GitHub state, CI logs, both branches' code for the open items, all four Phase 5 reports | §2 and §4 (guest lifetime inconsistency, KI-028 not implemented, FB-6…8 unanswered, KI-032 confirmed from the CI log) | Done; Stage B will use independent reviewers |
| Independent reviewers | None in Stage A | The brief says not to repeat reviews without a reason; the reports' 13+ reviews are recorded as evidence and will be checked in Stage B | — | — |

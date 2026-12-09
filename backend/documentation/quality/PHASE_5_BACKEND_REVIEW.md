# Phase 5 backend: independent reviews

Branch `feature/phase-5-backend`, PR #8. Base `12c8883`. Review rounds: first reviews on `a6536db` (fixes `5efd00a`); re-review (fixes `8982f2a`, `9bdc480`); Project Archaeologist, Adversarial Reviewer and Release Auditor on `8982f2a`/`9bdc480` (fixes `a4a3ba8`); verification of `a4a3ba8` below.

Follows the owner's "Phase 5 Specialist Agent Orchestration & Independent Review" charter and the backend tasking. Reviewers were read-only on the repository (copies under `/tmp`, own databases, respx only, no real SMS); every fix was made and re-tested by the Backend session.

## Agent Activity Register

| # | Role (charter) | Agent / plugin actually used | Scope | Findings | Verification status |
|---|---|---|---|---|---|
| 1 | Project Archaeologist | `feature-dev:code-explorer` (Feature Dev plugin) | Reuse map of accounts, notifications, core limits, basket, settings; library comparison (Turnstile, Africa's Talking SDK, basket libraries). **Ran after implementation**, not before coding as the charter asks (the Stage 0 map was written by the Backend session itself); read-only tools, no shell or git | ARCH-1…10 (2 Medium, rest Low/Info) | ARCH-6 = NEW-1 fixed and verified; ARCH-2/8/9 fixed in `a4a3ba8`; ARCH-1/3/4/7 recorded as pending |
| 2 | Backend/API Reviewer | `feature-dev:code-reviewer` (Feature Dev plugin) | Basket, limits, sign-in wrapper, SMS. Read-only tools, **could not run tests** | M1–M4, L1–L6 | Fixes verified by the re-reviewer (#6) |
| 3 | Security Researcher | `code-modernization:security-auditor` (substitute). **The Claude Security plugin could not run**: its scan needs the Workflow tool, which this session does not have; no plugin scan was started | Whole Phase 5 diff; reproduced findings with its own tests | SEC-P5-1…11 (1 High) | High fixed and verified (#6); open items KI-029/030/031 |
| 4 | Test & QA Engineer | `general-purpose` agent (no QA agent type installed) | Suite, coverage, concurrency loops, random order, exploratory tests | QA 1–15 | Fixed items verified by #6 and tests |
| 5 | Adversarial Reviewer | `general-purpose` agent, told not to read summaries or reports first | Actual diff only; attempted to break the implementation | ADV-1…11 + info | Fixes in `a4a3ba8`; verification by the same agent: see "Verification of a4a3ba8" |
| 6 | Re-reviewer (charter §4: rerun after fixes) | `general-purpose` agent (two rounds, same agent) | Each fix in `5efd00a` and `8982f2a` | RR-1…7, NEW-1, L-1…3, I-1/2 | All PASS after `9bdc480` |
| 7 | Release Auditor | `general-purpose` agent | Tests, CI on PR #8 (incl. Real-stack), migrations forward/back, dependencies, settings, docs, rollback | REL-1…9 | REL-1…6 fixed in `a4a3ba8`; REL-7…9 notes for Phase 8 |
| — | Frontend Reviewer, Integration Reviewer | Not run by the Backend session | Frontend Phase 5 and the end-to-end journeys belong to the Frontend session and the Architect's verification (plan §9) | — | — |
| — | Superpowers TDD / subagent-driven development, Official Code Review | Not used | Implementation was done by the Backend session directly; the official PR review (`code-review:code-review`) is left for the Architect at merge time to avoid a redundant pass | — | — |

Agent count is not the measure: the High (SEC-P5-1) and the most useful Medium items (NEW-1, ADV-2, ADV-7) came from reviewers reproducing behaviour, not from reading.


## Reviewers

| Area | Agent | Notes |
|---|---|---|
| Security | `code-modernization:security-auditor` (dedicated security agent) | Read all changed files and allauth's code-request flow; reproduced findings with throwaway tests under `/tmp` against a separate test database; no network calls |
| Code correctness | `feature-dev:code-reviewer` | **Read-only tools only (no shell)**: it read the code but could not run tests; its findings are from reading. Basket migration 0002, `selectors.py`, `images.py`, `openapi.py`, prod/test settings were not reviewed by it (covered by the security and QA reviews) |
| QA / tests | `general-purpose` agent acting as QA engineer | No dedicated QA agent type exists in this session. Ran the suite, coverage, concurrency loops, random order, and exploratory tests on a copy of the repository |
| Re-review | `general-purpose` agent | Checked each fix in `5efd00a`; see the last section |

No reviewer edited the repository. All fixes were made by the Backend session and re-tested.

## Findings and outcome

Severity: the reviewer's. **Fixed** means fixed in `5efd00a` with a regression test.

### Security (SEC-P5-*)

| ID | Sev. | Finding | Outcome |
|---|---|---|---|
| SEC-P5-1 | **High** | The hourly `purge_expired_cache` deleted rate-limit counters older than 1 hour, so the daily SMS budget and the 10/day per-number limit reset every hour (≈500 SMS/hour instead of /day) | **Fixed**: counters kept for two days; `parse_rate` refuses windows over one day; tests `test_hourly_cache_purge_keeps_todays_budget`, `test_purge_expired_cache_command` (daily window kept) |
| SEC-P5-2 | Medium | Staff and deactivated numbers never reach the SMS step: with no provider they got 401 while customers got 503 (status oracle), and with a live provider they answer faster (timing oracle) | **Status part fixed**: with no SMS provider every valid number gets 503 (`test_without_an_sms_provider_every_number_gets_503`). **Timing part open: KI-029** (owner decision; recommended a no-code notice SMS to staff) |
| SEC-P5-3 | Medium | One global SMS budget: Turnstile solves can exhaust it and block every sign-in until midnight; each new number creates a pending account and texts a real subscriber | **Open: KI-030** (owner/Architect). Mitigation added: staff warning at 80% of the budget |
| SEC-P5-4 | Low | `max_quantity` / `available_quantity` reveal exact free stock below 99 | **Open: KI-031** (product decision) |
| SEC-P5-5 | Low | Per-IP counter incremented before Turnstile: token-less floods from a shared carrier IP lock others out | **Fixed**: 300/min cap before Turnstile; the 30/min limit counts only requests that passed Turnstile |
| SEC-P5-6 | Low | 10 Turnstile solves can block one chosen number for a day | Accepted (inherent in a per-number limit); documented |
| SEC-P5-7 | Low | CI-only `DJANGO_ALLOW_TURNSTILE_TEST_KEYS` fails open if copied to a real host | **Fixed**: production refuses the flag together with Africa's Talking |
| SEC-P5-8 | Low | Purge could delete a pending account while its owner is signing in | **Fixed**: a new code request restarts the 24-hour clock |
| SEC-P5-9 | Info | Planted session cookie could inject guest lines into the victim's basket at sign-in | Existing KI-017 (`__Host-` cookie names before launch) |
| SEC-P5-10 | Info | A valid ICC profile can still carry data inside its tags | Accepted: staff-only uploads, 64 KB cap |
| SEC-P5-11 | Info | Guest sessions/baskets can grow the database | Pending work: schedule `clearsessions` and the purges (Phase 8) |

### Code review (M*, L*)

| ID | Sev. | Finding | Outcome |
|---|---|---|---|
| M1 | Medium | Adding more or lowering a quantity overwrote `price_seen_kes`, silently hiding `price_changed` | **Fixed**: only the review step accepts a new price (`test_adding_more_or_lowering_does_not_hide_a_price_change`) |
| M2 | Medium | Two tabs' first guest writes could create two baskets | **Fixed for tabs sharing a session** (session row locked and saved inside the transaction; threaded test). A brand-new browser with no session yet: **KI-028**, accepted |
| M3 | Medium | An exception in the basket merge could fail sign-in | **Fixed**: logged, sign-in continues (`test_a_merge_failure_never_blocks_sign_in`) |
| M4 | Medium | Totals counted shared stock twice (product line + kit using it) | **Fixed**: stock allocated in basket order (`test_shared_stock_is_counted_once_in_the_totals`) |
| L1 | Low | Empty basket with a zone shows total = delivery fee | Accepted (estimate; checkout recomputes in Phase 6) |
| L2 | Low | `parse_rate` crashed on `3/0s` or `3/10m` from the environment | **Fixed**: strict parser + start-up check `sokofresh.E001` |
| L3 | Low | Rolled-back first add leaves a token in the session | Accepted (harmless; next write creates a basket) |
| L4 | Low | Service-level `validation_error` defaulted to 409 | **Fixed**: 422 |
| L5 | Low | Non-object Turnstile JSON → 500 | **Fixed** (also non-list `error-codes`) |
| L6 | Low | Counter table growth | Already purged by `purge_expired_cache` |

### QA

| # | Sev. | Finding | Outcome |
|---|---|---|---|
| 1 | High | Guest two-tab race untested (and real) | Fixed with M2 + threaded test |
| 2 | High | Signed-in two-tab test detects a missing lock only ~2/5 runs | Partly: test kept; stronger deterministic race test listed as pending (Low risk: locks reviewed by two reviewers) |
| 3 | Medium | Odd Cloudflare JSON → 500 | Fixed with L5 |
| 4 | Medium | Merge notice did not count the 99 cap | **Fixed** (`test_merge_reports_the_99_cap`) |
| 5 | Medium | Merge never tested through the real code sign-in | **Fixed** (`test_merge_through_the_real_code_sign_in`, incl. wrong code merges nothing) |
| 6 | Medium | Basket write throttle never exercised | **Fixed** (`test_basket_writes_are_rate_limited`) |
| 7 | Medium | Rate-limit gaps: parallel per-IP, window reset; `phone_day` windows are epoch-aligned (reset 03:00 Nairobi) | Partly; epoch alignment accepted and documented; window-reset tests pending |
| 8 | Medium | Enumeration: inactive users untested | **Fixed** (`test_inactive_number_gets_the_customer_answer_and_no_sms`) |
| 9 | Medium | Smoke script does not touch the basket | Pending (with the Frontend's real-backend basket tests) |
| 10–15 | Low | Network guard, log formats, token boundary, PATCH/DELETE CSRF (**fixed**), account-zone precedence (**fixed**), loose 400/422 assertions, live AT settings acceptance | Listed in the completion report |

pytest-randomly is **not installed** in the project (the brief assumed it); the QA reviewer ran a random order with `uv run --with pytest-randomly`: 361 passed.

## Project Archaeologist (ARCH-*)

| ID | Sev. | Conf. | Finding | Status |
|---|---|---|---|---|
| ARCH-1 | Medium | Medium | Admin password limits still use allauth's cache limiter, while `ratelimit.py` says allauth's counters undercount; installed allauth 65.23 locks around its counters, so the claim may be outdated | Open (Low risk): re-measure admin login under parallel load in Phase 8 hardening; recorded in pending work |
| ARCH-2 | Low | High | allauth `request_login_code` limit duplicates the atomic limits; raising the atomic ones has no effect | Fixed (documented as a deliberate backstop in `base.py`) |
| ARCH-3 | Low | Medium | IPv6 clients can rotate within a /64 to get fresh per-IP buckets | Open: pending (shared `client_ip()` helper) |
| ARCH-4 | Info | High | Client IP derived twice (DRF, allauth), kept in step by one setting | Open: note |
| ARCH-5 | Info | Medium | No Turnstile library fits (form widgets; would bypass `outbound_client`); hostname/action not checked | Accepted; hostname check pending |
| ARCH-6 | Medium | Med-High | One refused number set a site-wide outage | **Fixed** (NEW-1, ADV-1) |
| ARCH-7 | Info/Low | Medium | No basket library fits; CSRF mapping duplicated; delivery-fee logic inline | Accepted; CSRF mixin and fee helper to move to `apps/core`/`apps/delivery` in Phase 6 |
| ARCH-8 | Low | Medium | Signup reimplemented (justified); `date_joined` reused as the pending clock; allauth unpinned; signup-off path untested | allauth pinned `<66`; signup-off test added; `pending_since` field pending |
| ARCH-9 | Low | High | Stale comments | Fixed |
| ARCH-10 | Info | High | Admin MFA not in Phase 5 | By design: P5-MFA not confirmed by the owner (KI-007) |

## Release Auditor (REL-*)

| ID | Sev. | Conf. | Finding | Status |
|---|---|---|---|---|
| REL-1 | Medium | High | Column without a database default: a code-only rollback breaks user inserts; no rollback runbook | **Fixed**: `db_default=False` (accounts 0007); runbook in the completion report |
| REL-2 | Medium | High | Sign-up (S-1) switched on by default in production before approval | **Fixed**: off by default in production, on in dev/tests |
| REL-3 | Low | High | Two variables missing from `.env.example`; report claim wrong | Fixed |
| REL-4 | Low | High | Smoke script never touched the basket | Fixed (GET, CSRF 403, add, cookie flags); checked by hand against production settings |
| REL-5 | Low | High | Stale PROJECT_STATE / handover; no error body examples | Fixed |
| REL-6 | Info | High | API.md omitted the 300/min pre-Turnstile cap | Fixed |
| REL-7 | Info | High | Purge jobs need host cron | Phase 8 (pending work) |
| REL-8 | Info | High | Production now needs real Turnstile keys even with SMS off | Deployment checklist note |
| REL-9 | Info | Medium | Migration locking/privileges on Neon; trigger count not locked | Trigger fixed (ADV-9); lock_timeout note for Phase 8 |

## Adversarial Reviewer (ADV-*)

| ID | Sev. | Conf. | Finding | Status |
|---|---|---|---|---|
| ADV-1 | Medium→Low | High | Refused recipient → site-wide outage (401/502 still did after `9bdc480`) | **Fixed** (all per-recipient codes) |
| ADV-2 | Medium | High | One address can use up the whole SMS budget | **Fixed for one address** (50/day share); distributed case = KI-030 (owner) |
| ADV-3 | Medium | High | Timing reveals staff/inactive numbers | **Open: KI-029, owner decision before live SMS** |
| ADV-4 | Medium | High (mechanism) / Low (likelihood) | First guest write during sign-in in another tab is orphaned by `cycle_key` | Open: KI-028; frontend to hold basket writes during sign-in |
| ADV-5 | Low | High | F-32 contradicted the code | Fixed (contract corrected) |
| ADV-6 | Low | High | `reauthenticate/code/*` sent SMS without Turnstile/limits | **Fixed** (404) |
| ADV-7 | Medium | High | Forged cross-site posts used up a shared IP's basket-write allowance | **Fixed** (CSRF before throttle); per-session keying pending with KI-014 |
| ADV-8 | Low | High | Stale pre-sign-in cookie on an in-flight write signs the customer out | Open: KI-028 (frontend guidance) |
| ADV-9 | Low | High | Trigger not safe under concurrent writes | **Fixed** (basket 0003 locks the basket row) |
| ADV-10 | Low | High | Unmerged guest lines only counted | **Fixed** (`items_not_merged`, contract v0.3.2) |
| ADV-11 | Low | High | 10 solves lock a chosen number out until 03:00 Nairobi | Accepted (inherent; same as SEC-P5-6) |
| Info | — | — | Renamed sandbox provider not refused; local-format numbers created pending accounts; recycled numbers blocked by inactive accounts; `"2"` accepted as quantity; PROTECT on kits; CI never confirms a code under production settings | First two **fixed**; rest recorded |

## Verification of a4a3ba8 (adversarial reviewer, second pass)

All checked fixes **PASS**: ADV-1 (per-recipient codes no outage; service failures still do), ADV-2 per-address share, ADV-5, ADV-6, ADV-7 (80 forged writes, then a legitimate one succeeds), ADV-9 (parallel inserts serialised; migration forward/back/forward), ADV-10 (schema-valid; old session notices still valid), renamed sandbox provider, local-format numbers, REL-1 (`db_default` lets 0005-era inserts succeed at 0007), sign-up off (no 500, same answers, no SMS for unknown numbers). Related suites: 438 passed in its run.

New: **ADV-12** (Medium) with sign-up off, timing separates customers from everyone else → added to KI-029 (owner decision; no effect while SMS is off). **ADV-13** (Low) spaces around an E.164 number got "code sent" with no account → **fixed** (`strip()`), test added.

## Re-review

A general-purpose agent re-checked every fix in `5efd00a` on a copy of the repository, against a separate database, with respx stubs only. Its full-suite run: 855 passed, 1 failed (`test_flooding_does_not_reset_the_per_phone_code_limit`, a pre-existing window-boundary flake: its requests straddled a 600-second window; the file passed 6/6 when re-run).

| Item | Verdict |
|---|---|
| SEC-P5-1, SEC-P5-5, SEC-P5-7, SEC-P5-8, M1, M3, parse_rate/E001, 99-cap notice, Turnstile odd JSON | PASS (evidence in the agent's report: purge vs every window length, Nairobi-midnight budget, nested-transaction merge failure, etc.) |
| SEC-P5-2 | PASS for its scope (no provider: identical status, body, headers, counters for staff, superuser, inactive, customer, pending, unknown) |
| M2 | PASS: with the fix removed the threaded test failed 5/5; with only the lock, 3/3; with the full fix it passed 6/6 |
| M4 | PASS for totals |

New or residual items from the first re-review (none Critical or High), all **fixed in `8982f2a`**; the same agent then re-verified them (all PASS) and found NEW-1 (Medium: one refused number stopped codes for everyone) and L-1…L-3, **fixed in `9bdc480`**:

| ID | Sev. | Item |
|---|---|---|
| RR-1 | Medium | During a provider outage, staff and deactivated numbers still answer 401 while customers get 503 (SEC-P5-2 residual) |
| RR-2 | Low | After a failed first guest add, the session keeps a token to a rolled-back basket and the M2 lock is skipped next time |
| RR-3 | Low | Fixed-window rate-limit tests can flake at a window boundary (pre-existing) |
| RR-4 | Low | `limited_stock.available_quantity` does not use the same allocation as the totals |
| RR-5 | Low | The CI-flag check matches the Africa's Talking class by name |
| RR-6 | Low | After a swallowed merge failure, guest items are hidden until the next sign-in and lost at sign-out |
| RR-7 | Info | The one-day window maximum is defined twice and not enforced in `hit()` |


## Stage A backend round (2026-12-08): re-review of `d62e5d7`

Reviewer: `code-modernization:security-auditor` (read-only; own copy and database; respx only). Suite in its run: 910 passed. Verdicts: BE-1 PASS on code (18 startup combinations tried; nothing sensitive logged), BE-2 PASS with a deviation, BE-3 PASS as worded (goal partly met), BE-4 PASS, BE-12 PASS.

| ID | Sev. | Finding | Status |
|---|---|---|---|
| SA-1 | Low | Relative session expiry: a failed write (409) or any session save restarted the 30 days | **Fixed**: absolute expiry date; token re-assigned only when it differs; test |
| SA-2 | Low | `counted_quantity` / line totals still show stock below 99 | Accepted residual (KI-031, F-28 and docstring say so) |
| SA-3 | Low | Merge cap and yes/no probing reveal stock | Accepted residual (KI-031) |
| SA-4 | Low | CI SMS file: fixed `/tmp` path, symlinks followed, shared permissions kept | **Fixed**: `$RUNNER_TEMP`, 0700 folder, `O_NOFOLLOW`, owner and 0600 checked; tests |
| SA-5 | Low | Missing/relative `SMS_CI_OUTBOX_FILE` failed only at send time | **Fixed**: refused at startup; tests |
| SA-6 | Low | Smoke "no doubling" was trivially true | **Fixed**: a real doubling round (guest re-adds, third sign-in → 3 items, 1 line, 1 combined) with a second number |
| SA-7 | Info | No CI evidence until pushed | Pushed; see PR #8 checks |
| SA-8 | Low | `GUEST_BASKET_MAX_IDLE_DAYS` below 1 accepted | **Fixed**: production refuses it; tests |
| SA-9 | Info | v0.3.3 announcement wording ("or 0 when sold out") | **Fixed** in CONTRACTS.md |
| SA-10 | Info | Legacy session notice shows slug as name | Accepted (one-time, notices pending at deploy) |
| SA-11 | Info | Test comment not proven | **Fixed** (session expiry asserted) |
| SA-12 | Info | Real-stack CI no longer runs the "no provider" 503 path or sign-up off | Accepted: covered by unit tests (`test_without_an_sms_provider_every_number_gets_503`, `test_with_account_creation_off_…`) |

Local evidence after fixes: `uv run pytest -q` 918 passed; the full real-stack smoke under production settings behind `next start` passed (63 checks, including three sign-ins, merge, sign-out and the doubling round); the SMS file was 0600 in a 0700 folder and the Django log held no code or full number.

## Stage B round 1 (2026-12-09): re-review of `b1dbf39`

Reviewer: `general-purpose` agent (read-only; own copy and database). Suite in its run: 935 passed. R-2, R-3, R-4 PASS (every mutant killed except one equivalent); R-5 PASS with a residue; **R-1 FAIL (incomplete)**.

| ID | Sev. | Finding | Status |
|---|---|---|---|
| SB-1 | Medium | Merge still exceeded stock when the item was in stock but the customer's other lines used it all ("limit 0" was treated as sold out): kit overlap gave demand 45 at stock 40; a combined line could be raised; an older merged line could take counted units from the customer's own line | **Fixed**: "sold out" = no stock at all; otherwise a combined line keeps the customer's quantity and a guest-only line is not moved (listed in `items_not_merged`). Five tests (S1, S2, S6, S10, S12), all failing on `b1dbf39`. CONTRACTS.md F-30 and log updated; **Architect to confirm the definition** |
| SB-2 | Low | PROJECT_STATE headers, Git row, handover step 1 and two settings comments still had old `main` commits and "S-1 proposed" | **Fixed** |
| — | Note | R-1 tests (b) and (d) are regression guards (passed on the old code too) | Recorded |

Verification of `5d8a054` (same reviewer): SB-1 **PASS** (18 merge probes; only pre-existing over-stock or truly sold-out lines stay above stock, by design), SB-2 **PASS**, suite 940 passed, contract and frontend types byte-identical. For the Architect to confirm (not findings): pre-existing over-stock with no stock left keeps the customer's line and still reports `quantity_capped`; a truly sold-out kit sharing an in-stock part still moves (unavailable, counted 0).

| ID | Sev. | Finding | Status |
|---|---|---|---|
| SB-3 | Low | Frontend merge notice (`merge-notice.ts`, PR #9) says items were not added "because a basket holds at most 50 different items"; since SB-1 an item can also be left out for lack of stock | **Open, Frontend** (Architect to choose: neutral wording, or a per-item `reason` in a minor contract change) |

# Phase 5 backend: independent reviews

Branch `feature/phase-5-backend`, reviewed range `12c8883..5efd00a` (reviews ran on `a6536db`; fixes in `5efd00a`).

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

## Re-review

A general-purpose agent re-checked every fix in `5efd00a` on a copy of the repository, against a separate database, with respx stubs only. Its full-suite run: 855 passed, 1 failed (`test_flooding_does_not_reset_the_per_phone_code_limit`, a pre-existing window-boundary flake: its requests straddled a 600-second window; the file passed 6/6 when re-run).

| Item | Verdict |
|---|---|
| SEC-P5-1, SEC-P5-5, SEC-P5-7, SEC-P5-8, M1, M3, parse_rate/E001, 99-cap notice, Turnstile odd JSON | PASS (evidence in the agent's report: purge vs every window length, Nairobi-midnight budget, nested-transaction merge failure, etc.) |
| SEC-P5-2 | PASS for its scope (no provider: identical status, body, headers, counters for staff, superuser, inactive, customer, pending, unknown) |
| M2 | PASS: with the fix removed the threaded test failed 5/5; with only the lock, 3/3; with the full fix it passed 6/6 |
| M4 | PASS for totals |

New or residual items from the re-review (none Critical or High), to be fixed next on this branch:

| ID | Sev. | Item |
|---|---|---|
| RR-1 | Medium | During a provider outage, staff and deactivated numbers still answer 401 while customers get 503 (SEC-P5-2 residual) |
| RR-2 | Low | After a failed first guest add, the session keeps a token to a rolled-back basket and the M2 lock is skipped next time |
| RR-3 | Low | Fixed-window rate-limit tests can flake at a window boundary (pre-existing) |
| RR-4 | Low | `limited_stock.available_quantity` does not use the same allocation as the totals |
| RR-5 | Low | The CI-flag check matches the Africa's Talking class by name |
| RR-6 | Low | After a swallowed merge failure, guest items are hidden until the next sign-in and lost at sign-out |
| RR-7 | Info | The one-day window maximum is defined twice and not enforced in `hit()` |

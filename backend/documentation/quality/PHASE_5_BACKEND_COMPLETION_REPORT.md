# Phase 5 backend: completion report

Branch `feature/phase-5-backend` (from `origin/main` `12c8883`). Brief: `docs/PHASE_5_PLAN.md` §2–§4, §6–§8 and the owner's Phase 5 backend instructions. **Not merged**: the owner merges after the Architect's verification.

## Status in one paragraph

The basket (B-4…B-7), the sign-in code request with Turnstile, atomic limits and a daily SMS budget (B-2, B-8…B-10), the Africa's Talking SMS backend and the owner's sandbox command (B-3), housekeeping (B-11) and the carry-overs (B-12: FB-1…FB-5, BSEC-2, BSEC-3) are implemented and tested, contract first (v0.3.0 → v0.3.1). Three independent reviews found one High issue (fixed) and several Medium ones (fixed, or open for an owner decision); a re-review checked the fixes. **Quality gate for development: passed, with decisions open (below).** Not ready for live SMS until KI-029/KI-030 are decided and the owner's sandbox check is done. **P5-MFA and P5-DEL were not implemented** (not confirmed by the owner).

## What was built

| Item | Where | Notes |
|---|---|---|
| B-1 contract | `shared/contracts/openapi.yaml` v0.3.1 (generated), `shared/documentation/CONTRACTS.md` Phase 5 section | Basket in OpenAPI; sign-in flow, errors and changes after publication in CONTRACTS.md (proposal S-0) |
| B-2 account on first code | `apps/accounts/views.py`, `signals.py`, `purge_unverified_accounts` | Proposal **S-1** (D-067, awaiting Architect/owner). allauth `auth/signup`, `auth/phone/verify(/resend)`, `auth/code/resend` → 404 |
| B-3 Africa's Talking | `apps/notifications/sms.py`, `send_test_sms`, `documentation/integrations/AFRICAS_TALKING.md` | httpx via `outbound_client`; sandbox/live by env; retry only when nothing was sent; production refuses sandbox. **Not switched on** |
| B-4…B-7 basket | `apps/basket/` (models, migrations 0001–0002 with a 50-line trigger, services, serializers, views, signals) | Guest + customer, prices from the catalogue, aggregate stock, no reservation, warnings, delivery estimate, merge on sign-in (D-064), CSRF for guests |
| B-8 Turnstile | `apps/accounts/turnstile.py` | Header `X-Turnstile-Token`; fails closed; Cloudflare test keys answered offline; production refuses them |
| B-9 SMS budget | `apps/notifications/sms.py` | `SMS_DAILY_BUDGET` (default 500, owner to confirm), Nairobi day, atomic; warnings at 80% and when used up |
| B-10 atomic limits | `apps/core/ratelimit.py` | Anonymous, user, basket (60/min) and code-request limits on one PostgreSQL counter (KI-024 resolved); strict rate parser + start-up check |
| B-11 housekeeping | `purge_guest_baskets` (30 days idle), read-only basket admin (Staff/Admin view only) | |
| B-12 carry-overs | FB-1 minimums, FB-2 `has_demo_data`, FB-3 seed announcement, FB-4 ranking, FB-5 answered; BSEC-2 ICC check, BSEC-3 extension | BSEC-4 (permission sync re-grants removed permissions) **not done**: needs a small record table; listed below |

New environment variables (all in `backend/.env.example` since the release audit's REL-3 correction): `DJANGO_ACCOUNT_SIGNUP_OPEN` (S-1 switch: on in dev/tests, **off in production by default** until approved), `DJANGO_THROTTLE_ANON/USER/BASKET`, `DJANGO_LOGIN_CODE_LIMIT_IP_PRE/IP/PHONE/PHONE_DAY`, `SMS_DAILY_BUDGET`, `AFRICASTALKING_*`, `TURNSTILE_*`, `DJANGO_ALLOW_TURNSTILE_TEST_KEYS` (CI only). **No new dependencies.**

## Tests and checks (actually run)

| Check | Command | Result |
|---|---|---|
| Backend suite | `cd backend && uv run pytest -q` | **886 passed** (on the final commit) |
| Lint / format | `uv run ruff check . && uv run ruff format --check .` | clean |
| Migrations | `uv run python manage.py makemigrations --check --dry-run` | no changes |
| System checks | `uv run python manage.py check` | no issues |
| Contract drift | `uv run python manage.py spectacular --file /tmp/o.yaml` vs `shared/contracts/openapi.yaml` | identical |
| Dependency audit | `uv export … --all-groups` then `uv run pip-audit -r … --disable-pip` | no known vulnerabilities |
| Concurrency tests | `uv run pytest -q -k "parallel or two_tabs"` ×3 | 6 passed each time |
| Coverage (new code) | `coverage run -m pytest …` | `views.py` 98%, `turnstile.py` 97%, `sms.py` and `ratelimit.py` 100%, `basket/services.py` 95% (QA reviewer's run) |
| Frontend after contract regeneration | `npm run typecheck`, `npm run lint`, `npm test` | clean, clean, **584 passed** |
| Production-settings Django by hand | `runserver` with `config.settings.prod` + curl | code request 503 `sms_unavailable` (no provider), 400 `turnstile_failed`, 403 `csrf_failed`, signup 404; logs masked |
| GitHub CI | Backend CI, Frontend CI, Secret scan, **Real-stack CI on PR #8** | all green on `8982f2a` (release auditor); later commits: see PR #8 checks |

Not run here: the full real-stack smoke script (needs `next start`; runs in Real-stack CI on the PR); real Africa's Talking (owner only, by design).

## Reviews

Details and the **Agent Activity Register**: `PHASE_5_BACKEND_REVIEW.md`. Seven roles ran (Archaeologist, Backend/API, Security, QA, Adversarial, Re-reviewer, Release Auditor); the Claude Security plugin could not run (no Workflow tool in this session), so a separate security agent stood in. One High (SEC-P5-1) and several Medium findings were fixed and re-verified; open items are owner decisions (KI-029, KI-030, KI-031) or accepted Low races (KI-028).

## Rollback (if PR #8 is reverted after a deployment)

1. With the **new code still deployed**, delete pending accounts that never signed in: `uv run python manage.py purge_unverified_accounts` (or delete all `pending_first_sign_in=True` customers if you want none left).
2. Still with the new code: `uv run python manage.py migrate basket zero` (**deletes every basket**) and `uv run python manage.py migrate accounts 0005` (drops the pending flag).
3. Deploy the old code. Sessions holding `sokofresh_guest_basket` keys are harmless (ignored).
4. If the code was reverted first by mistake: the pending column has a database default (accounts 0007), so user inserts keep working; run steps 1–2 from the new code later.

## Decisions needed (owner / Architect)

1. **S-0**: where the sign-in contract lives (recommended as built).
2. **S-1**: first code creates the account (built; **off in production by default** until approved; on in development and tests).
3. **Guest basket lifetime**: session cookie 14 days vs basket purge 30 days (kept 14).
4. **Production `SMS_DAILY_BUDGET`** (default 500).
5. **KI-029**: staff timing oracle — recommended: send staff a no-code notice SMS.
6. **KI-030**: budget exhaustion as a sign-in denial of service — recommended: a share reserved for returning customers.
7. **KI-031**: exact stock in basket errors — keep or cap at the low-stock number.
8. **P5-MFA / P5-DEL**: still unconfirmed, so not built.

## Outstanding (Low)

- BSEC-4 permission sync re-grants removed permissions.
- KI-028 two tabs of a brand-new browser can create two guest baskets.
- Tests: deterministic signed-in race test; window-reset tests; parallel per-IP test; global network guard (pytest-socket or autouse respx); pytest-randomly not installed; basket checks in the real-stack smoke script.
- `phone_day` windows are epoch-aligned (reset 03:00 Nairobi), unlike the budget (midnight).
- Phase 8: schedule `purge_unverified_accounts`, `purge_guest_baskets`, `clearsessions`.

## Handover

**Frontend:** hold basket writes while the sign-in confirm request is in flight, then refetch the basket (KI-028). Build against contract v0.3.2 and the CONTRACTS.md Phase 5 section. Send `X-Turnstile-Token` on `auth/code/request` only (site key `1x00000000000000000000AA` in development; CSP needs `https://challenges.cloudflare.com` in `script-src` and `frame-src`). Handle 429 (`Retry-After`) and 503 `sms_unavailable`; resend = request again. Basket: every response is the whole basket; switch on error `code`; show `warnings`; call `POST /basket/review` when the customer accepts new prices. Two frontend files were touched only to keep CI green: provisional wording for the four basket error codes in `src/api/errors.ts` (yours to change) and the contract test now expects FB-1 to reject the deliberately negative mock price. `store-settings.has_demo_data` replaces inferring demo data from zones (FB-2). Kit names: suggestion `lang="sw"` (FB-5).

**Architect:** verify per plan §9 on this branch; decide S-0/S-1 and items 3–7 above.

**Owner:** run the sandbox check in `backend/documentation/integrations/AFRICAS_TALKING.md` on your own computer (never paste the key into chat). Review and merge the PR only after the Architect's verification.

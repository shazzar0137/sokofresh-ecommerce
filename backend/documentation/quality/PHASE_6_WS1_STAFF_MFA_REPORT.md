# Phase 6 WS-1: Staff two-step sign-in (completion report)

_Backend Engineer, 2026-12-16. Branch `feature/phase-6-staff-mfa` (base `main` `45c21cc`). Plan: `docs/PHASE_6_PLAN.md` §4 G-1. Decisions: D-031, D-081, D-096; ADR-0015._

## 1. What was asked and what was built

| Requirement (G-1 / WS-1 brief, as changed by the owner in D-096) | Status | Evidence |
|---|---|---|
| Every staff password sign-in to admin needs a second factor | **Done**: password, then a 6-digit code emailed to the staff member | `apps/core/admin_site.py`, `apps/core/admin_forms.py`; tests `test_a_correct_password_emails_a_code_but_does_not_open_admin`, `test_the_emailed_code_completes_the_sign_in_for_12_hours` |
| One-time recovery codes, stored safely, shown once | **Done**: 10 codes, about 80 bits, SHA-256 digests only, deleted on use | `RecoveryCodeDevice` / `RecoveryCode` (migration 0008); tests `test_a_recovery_code_works_once`, `test_recovery_codes_are_stored_only_as_digests` |
| Replay prevention, rate limiting, brute-force protection | **Done**: one-use codes (row-locked), 5-minute life, every POST counts against the existing 5-per-15-minutes account limit (cleared only by a complete sign-in), per-IP limits, django-otp slow-down after wrong codes, one-minute resend pause | tests for reuse, parallel reuse, expiry, throttle, shared attempt count, resend pause |
| Non-enrolled staff cannot enter admin | **Done** | `test_staff_without_two_step_sign_in_cannot_enter` |
| Auditable superuser reset of another staff member, no permanent bypass | **Done**: `manage.py staff_mfa reset` (names the superuser, logged with masked numbers, ends sessions); django-otp's device admin removed | command tests; `test_a_reset_signs_the_user_out_of_admin_everywhere`; `test_django_otp_device_pages_are_not_in_admin` |
| Remove `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` once MFA works | **Done**; production instead refuses to start without SMTP over TLS/SSL and a sender on the site's domain | `config/settings/prod.py`; settings tests |
| No other path bypasses MFA; admin login limits not weakened | **Done**: `has_permission` requires the admin-page sign-in flag, a verified second step whose device still exists, and a sign-in less than 12 hours old | `test_a_session_with_the_admin_flag_but_no_second_step_is_refused`, session-time tests |
| Customer headless phone sign-in unchanged | **Done**: no change to allauth settings or routes; existing phone sign-in tests pass | `apps/accounts/tests/test_phone_login.py` |
| Staff guide | **Done** | `backend/documentation/admin/ADMIN_GUIDE.md` ("Signing in") |

Not built (owner's choice): authenticator app / QR codes, SMS codes, a self-service setup page. The email provider itself (Resend) is set up at deployment (KI-039).

## 2. Package choice (owner-approved)

django-otp 1.8.1 (core and `otp_email`; Unlicense; only depends on Django; tests against Django 6.1; releases with security fixes in Sept–Dec 2026; no open advisories found). allauth's MFA was rejected because its admin protection needs allauth's HTML sign-in pages, which `HEADLESS_ONLY` disables; re-enabling them would undo Phase 3/5 hardening. Details: ADR-0015.

## 3. Test results (actually run)

| Command (in `backend/`) | Result |
|---|---|
| `uv run pytest -q` | **999 passed** (was 944 on `main`; 40 new staff sign-in tests, updated admin helpers, new production-settings cases) |
| `uv run ruff check .` / `uv run ruff format --check .` | clean |
| `uv run python manage.py makemigrations --check --dry-run` | No changes detected |
| `uv run python manage.py spectacular --file /tmp/oa.yaml --fail-on-warn` then `cmp` with `shared/contracts/openapi.yaml` | identical (no API contract change) |

Each test added for a review finding was checked to fail with its fix removed (race lock, failed-send pause, SEC-002, SEC-003, SEC-005).

## 4. Security review and findings

| ID | Severity | Finding | Resolution |
|---|---|---|---|
| CR-1 / SEC-001 | Medium | The email device was read without a row lock, so one code could sign in two parallel requests (and throttle counts could be lost) | `select_for_update` on the email device; thread race test |
| CR-2 | Low | A failed email left a one-minute pause and an unsent code | Cleared on failure; test |
| SEC-002 | Medium | `new-codes` kept the recovery device, so a session signed in with a leaked code survived | New device each time; test |
| SEC-003 | Medium | django-otp's EmailDevice admin let a superuser session redirect someone's codes outside the logged command | Unregistered; test |
| SEC-004 | Low | Wrong codes can make the wait grow very long (lock-out by someone with the password) | Recovery-code wait capped at about 8.5 minutes; email-code wait left uncapped on purpose (the 5-per-15-minutes login limit is the binding control; a cap would only raise a password holder's guess rate); recorded as KI-039(b) with the remedy in the staff guide |
| SEC-005 | Low | The 12-hour limit was renewed whenever the session was saved | Fixed time from sign-in, checked in `has_permission`; tests |
| SEC-006 | Low | Production sender check only rejected "localhost" | Sender domain must match the site's hosts; tests |

Accepted, documented: whoever controls a staff mailbox controls that person's second step (staff guide asks for two-step sign-in on the mailbox); the emailed code is stored readably in the database for its 5 minutes (django-otp design); a correct password is revealed by the second form appearing (normal for two-step forms; the attempt limit applies).

## 5. Agent Activity Register

| # | Agent / tool | Role | Mode | Scope | Result |
|---|---|---|---|---|---|
| 1 | code-modernization: security-auditor | Adversarial map of the current admin sign-in (Milestone 1) | Read-only | Admin site, adapter, URLs, settings | No bypass today; H-1/H-2 design requirements, M-1…M-3, L-1…L-3; all used in the design |
| 2 | feature-dev: code-explorer | Django auth specialist: allauth MFA vs django-otp fit | Read-only | Repo + allauth + django-otp source | allauth MFA not viable with `HEADLESS_ONLY`; django-otp recommended |
| 3 | WebSearch / package download | Package research (maintenance, licence, advisories, Django 6.1) | Read-only (source downloaded to `/tmp`, not installed until approved) | django-otp, allauth, django-two-factor-auth | Comparison given to the owner |
| 4 | feature-dev: code-reviewer | Django correctness review of `029b92b` | Read-only | Branch diff | 1 Medium (race), 1 Low; fixed in `bf172da` |
| 5 | code-modernization: security-auditor | Adversarial security review of `029b92b` | Read-only, ran tests | Branch diff | 0 High; SEC-001…SEC-006; fixed in `bf172da` |
| 6 | code-modernization: security-auditor | Re-review of the fixes in `bf172da` | Read-only | Fix commit | See §6 |
| — | Claude Security "scan changes" | — | — | — | **Not available** in this session (its Workflow tool is missing); covered by rows 5 and 6 |
| — | Graphify, engineering:architecture, superpowers skills | — | — | — | Not used: discovery was done by direct code reading and the code-explorer agent; the ADR was written directly; test-first and verification were followed manually (each review fix's test was run without the fix to see it fail) |

The implementing session (Backend Engineer) wrote all code; no reviewer edited files.

## 6. Re-review of the fixes

Security auditor, read-only, on `bf172da` (ran `test_staff_mfa.py` and `test_settings.py`: 156 passed):

| Fix | Verdict |
|---|---|
| SEC-001 lock | Resolved |
| SEC-002 new codes end sessions | Resolved |
| SEC-003 device admin removed | Resolved |
| SEC-004 recovery wait capped, email wait uncapped | Resolved; uncapped email wait judged reasonable because the 5-per-15-minutes login limit is the binding control |
| SEC-005 fixed 12 hours | Resolved |
| SEC-006 sender domain | Partly: a public suffix such as `co.ke` was accepted |
| Failed-send pause | Resolved |

New, all Low/Info, fixed in the next commit with tests: (1) the sender check now refuses public Kenyan second-level names and requires the site's host or its parent (`no-reply@co.ke` refused, `no-reply@sokofresh.co.ke` accepted); (2) the email device is locked only when a typed code is checked, so a slow mail server never holds the row; (3) a 60-second clock tolerance on the 12-hour check. Final run: **999 passed**, ruff clean.

## 7. Migration, rollback and recovery

- **Migration `accounts.0008_staff_recovery_codes`** adds two tables (recovery-code device and codes); django-otp's own migrations add the email-device table. No existing table changes, so applying it is safe on a live database.
- **After deploying, nobody can open admin until enrolled.** Run `manage.py staff_mfa enrol` for the owner first (shell access is the authority), then for each staff member.
- **Rollback of the code** (redeploying the previous release): the new tables stay and are simply unused; the previous release still needs `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA=true` to start, which re-opens password-only admin, so roll back only as an emergency and record it. To remove the tables as well: `manage.py migrate accounts 0007` (drops the recovery codes) and `manage.py migrate otp_email zero` before deploying the old code.
- **Recovery** if email fails for everyone: staff use recovery codes; if those are gone too, the owner runs `staff_mfa reset` then `enrol` on the server (break-glass, logged).

## 8. Owner actions

1. Merge PR #13 (Phase 6 plan) first, then this PR, both with **Create a merge commit**.
2. Before any deployment (Phase 8): create the Resend account and verify the sending domain, set `DJANGO_EMAIL_HOST`, `DJANGO_EMAIL_HOST_USER`, `DJANGO_EMAIL_HOST_PASSWORD` (secret) and `DJANGO_DEFAULT_FROM_EMAIL` on the host (KI-039).
3. Then run `python manage.py staff_mfa enrol ...` for each staff member and hand over their recovery codes in person (staff guide).

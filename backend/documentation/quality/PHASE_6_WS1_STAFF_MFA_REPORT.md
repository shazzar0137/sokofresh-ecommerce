# Phase 6 WS-1 Completion Report: Staff two-step sign-in (MFA)

_2026-12-16. Branch `feature/phase-6-staff-mfa` (base `main` `45c21cc`). Plan: `docs/PHASE_6_PLAN.md` §4 G-1. Decisions: D-031, D-081, D-094; ADR-0015. Design and review detail: `documentation/security/STAFF_MFA_DESIGN.md`._

## What was built (verified)
- **Admin sign-in has two steps.**
  - **Password** (existing limits). It no longer signs anyone in; it remembers the waiting user for 5 minutes.
  - **Code.** A 6-digit authenticator code or a one-time recovery code, with one counter per account plus a per-IP counter, and django-otp's own pause after wrong codes.
- **Access rules:** admin needs staff, the admin flag and a verified second step. Access ends 8 hours after the code step, however active the session is.
- **Recovery codes:** 10 per person, stored only as SHA-256 hashes, each usable once (conditional update).
- **`manage.py enrol_staff_mfa <phone> [--reset]`:** the only way to set up or reset an authenticator.
  - It needs an interactive terminal and refuses customers and inactive accounts.
  - It shows a QR code, with the key as a text fallback, and confirms the first code.
  - It shows the recovery codes once.
  - A reset removes the old phone, the codes and all sessions (including ones waiting at the code step), only after the new phone is confirmed.
- **django-otp's own admin page** for authenticators is removed, so no one can read or add authenticators in admin.
- **`DJANGO_ACCEPT_ADMIN_WITHOUT_MFA`** and its production start-up gate are removed (`prod.py`, `.env.example`, Real-stack CI).
- **Customer phone + code sign-in** is unchanged; its tests still pass.
- **New dependencies** (owner-approved, D-094): django-otp 1.8.1 and segno 1.6.6. pip-audit: no known vulnerabilities.

## Tests (run locally, PostgreSQL)
| Command | Result |
|---|---|
| `uv run pytest -q` (whole backend) | **976 passed** (final run after all fixes; 942 before WS-1) |
| `uv run pytest apps/staff_mfa` | 34 passed |
| `uv run ruff check .` / `ruff format --check .` | Clean |
| `uv run python manage.py makemigrations --check --dry-run` | No changes |
| `uv run pip-audit` | No known vulnerabilities |

**New tests cover:**
- the password alone does not sign in;
- correct, wrong, reused and expired codes;
- unconfirmed devices are ignored;
- staff with no authenticator get the same error as a wrong password;
- the code page needs a correct password first, and a waiting password expires;
- the 8-hour hard limit;
- a wrong password is checked once;
- a session from another sign-in is refused (this replaces the old start-up gate);
- `next` is kept, and other sites are refused;
- recovery codes work once, are hashed and are replaced on re-issue;
- shared per-account limits across both code types, the per-IP limit, and counter clearing;
- django-otp's device pause;
- no admin page for authenticators;
- customers are refused;
- the same code sent twice at once is accepted once;
- the command: enrolment, terminal-only, unknown numbers, customers, wrong codes, already enrolled, reset sign-out (including waiting sessions), aborted reset keeps the old setup, and a QR code with no blank lines.

The existing admin sign-in fixtures now go through both steps.

**Known limit:** the parallel-request tests check that one of two simultaneous requests wins, but cannot force them to overlap. The row lock and the conditional update are the guarantee.

## Independent reviews
1. **Design review** (code-modernization security-auditor, before coding): H-1, M-1…M-4, L-1, L-2, all built in.
2. **Security implementation review** (code-modernization security-auditor, read-only; its run of the staff_mfa tests: 30 passed). No High findings and no bypass found. 1 Medium (8-hour hard limit) and 5 Low, all fixed or documented.
3. **Django correctness review** (feature-dev code-reviewer; read code only, ran nothing). 2 Medium (QR blank lines; reset order) and several Low, all fixed. The QR fix was checked: the old method gave 19 blank lines, the new one gives 0.

Claude Security's "scan changes" was not used: in this session its Workflow tool is unavailable, so the security-auditor agent was used instead.

## Not done / for later
- TOTP keys are stored readably by django-otp. Database dumps and backups are secrets; field encryption is a possible later improvement.
- Phase 8: the host must allow an interactive one-off command (`enrol_staff_mfa`). Use an IP-restricted admin URL if the host supports it.
- Live-SMS hardening is not part of this PR (separate PR, before live SMS).

## Owner actions
1. Merge PR #13 (the plan) first, then this PR. Both use **Create a merge commit**.
2. After merging, set up each staff member: `admin/ADMIN_GUIDE.md`, section "Two-step sign-in".

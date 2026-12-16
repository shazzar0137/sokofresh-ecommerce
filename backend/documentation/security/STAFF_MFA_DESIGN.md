# Staff MFA (Phase 6 WS-1, D-081 / KI-007): design note

_2026-12-16. Status: **built** on `feature/phase-6-staff-mfa` (owner approved django-otp 1.8.1 and segno, D-094; ADR-0015). The "current state" section below describes the code before this change._

## State before this change (verified in code)
- **One entrance only:** Django admin login on `SokoFreshAdminSite` (`apps/core/admin_site.py`):
  - password attempts are limited per account and per IP;
  - `has_permission` also needs a session flag that is set only by a login on the admin page.
- **No other staff routes:**
  - allauth headless password login and re-authentication are switched off (`config/urls.py`);
  - staff code login is refused (`AccountAdapter.pre_login`).
- **Production start-up gate:** production refuses to start unless `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA=true` (`config/settings/prod.py`).
- `allauth.mfa` ships inside the allauth package but is **not** in `INSTALLED_APPS`.

## Options compared

| | **django-otp 1.8.1** (recommended) | allauth MFA (bundled, not enabled) |
|---|---|---|
| Maintenance | Releases through 2026; 1.8.0 and 1.8.1 (Dec 2026) were security fixes. Test matrix includes Django 5.2, 6.0 and 6.1 (its `pyproject.toml`) | Part of allauth 65.23 (already pinned below 66) |
| Licence | Unlicense (public domain) | MIT |
| Fit with our admin | Built for Django admin: `OTPMiddleware`, `user.is_verified()`, TOTP device with replay protection (`last_t`) and throttling | Its MFA step runs only in allauth login flows. `HEADLESS_ONLY` disables its HTML pages, so we would call its *internal* modules from our own admin pages, or switch on headless MFA endpoints in the customer API |
| Customer sign-in | Untouched | At risk of change (shared flows) |
| Recovery codes | Its static tokens are stored in plain text, so we add a small hashed recovery device instead | Derived from a stored seed |
| New dependency | Yes, one small package (depends only on Django) | No |

Both store the TOTP key readably in the database (database backups must be treated as secrets).

## Recommended design
1. **Password step** (existing page and limits). It does **not** log the user in. It stores the pending user id and a time in the session and rotates the session key (M-1).
2. **Code page** (in the admin URLs, not behind `admin_view`; needs the pending user):
   - accepts a TOTP code or a recovery code;
   - one per-account counter (keyed on the pending user id, never a form field) plus a per-IP limit, both checked before any device (M-4);
   - the code check locks the device row inside a transaction (M-2);
   - on success: `login()`, then `otp_login()`, then set the admin flag (the login signal is updated to accept this page), then rotate the session key and set an **8-hour** session expiry (M-3).
3. `has_permission` also requires `request.user.is_verified()`.
4. **No web enrolment.** `manage.py enrol_staff_mfa <phone>`, run by the owner:
   - refuses inactive or non-staff users, and refuses to run without an interactive terminal (L-1);
   - prints the authenticator setup (QR code if approved, otherwise the text key);
   - confirms the first code;
   - prints 10 one-time recovery codes once;
   - deletes the unconfirmed device if aborted.

   `--reset` deletes the user's devices and sessions, then re-enrols, and writes an audit entry without secrets.
5. **Recovery codes:** a small custom device storing SHA-256 hashes of 16-character random codes (about 80 bits):
   - input is normalised before checking;
   - each code is used once with a conditional update (one row changed or refused);
   - the device has throttling and is never registered in admin.
6. **Remove django-otp's own admin page for TOTP devices** (H-1); a test proves it is not registered.
7. Remove `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` and its start-up gate only after the above is tested (L-2).

## Independent review (code-modernization security-auditor, read-only, 2026-12-16)
No bypass found in the current code. Design changes it required, all included above:

| # | Severity | Finding | Fix |
|---|---|---|---|
| H-1 | High | django-otp's admin page would let a verified staff member read another's TOTP key or add a device | Unregister it from the admin |
| M-1 | Medium | A full login after the password step only | Use a pending-user session until the code is checked |
| M-2 | Medium | Parallel use of one code (replay race) | Row lock on the device; conditional update for recovery codes |
| M-3 | Medium | 14-day sessions | 8-hour admin sessions |
| M-4 | Medium | Attempt limits doubled across device types | One counter per account, plus per-IP |
| L-1 | Low | Secrets printed to logs on hosted one-off jobs | Interactive terminal only |
| L-2 | Low | Removing the gate | Replace it with a test |

## Owner decision
Approved 2026-12-16 (D-094): django-otp `>=1.8.1,<2` and segno `>=1.6.6,<2`.

## Implementation review (2026-12-16, read-only, two reviewers)

**Security reviewer (code-modernization security-auditor).** No High issues and no way around the second step. Its run of the staff_mfa tests: 30 passed.

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Medium | The 8-hour expiry moved forward with each save (idle timeout only) | Sign-in time stored at the code step; `has_permission` ends access 8 h later and clears the session |
| 2 | Low | A failed password was checked twice; Django's own view could have logged someone in | The login page is rendered from the already-checked form |
| 3 | Low | The "not set up" message revealed a correct password | Same error as a wrong password; reason logged on the server |
| 4 | Low | `--reset` missed sessions waiting at the code step | Those are cleared too |
| 5 | Low | TOTP keys are stored in plain text by django-otp | Accepted and documented: database dumps and backups are secrets; field encryption is a later option |
| 6 | Low | This note was out of date | Updated |

**Django reviewer (feature-dev code-reviewer, reading only).**

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Medium | The QR code was printed with a blank line between rows (unscannable) | Rendered into a buffer, then written once; a test checks there are no blank lines (old method: 19 blank lines, new: 0) |
| 2 | Medium | `--reset` removed the old setup before the new one was confirmed, so an aborted run locked the person out | Old devices, codes and sessions are removed only after confirmation, in one transaction; a test covers an aborted reset |
| 3–5 | Low | Double password check, login-page context, the rate-limit-order test watched the wrong function | Fixed with security finding 2; the test now watches the password check itself |
| 6 | Low | Timing-sensitive tests (device pause, shared IP, barrier without timeout, global clock patch) | Device pause checked on the device; separate addresses; `Barrier(timeout=10)`; only the admin clock is moved |
| 7 | Low | Borrowed setting name | Renamed `STAFF_MFA_RECOVERY_THROTTLE_FACTOR` |
| 8–9 | Low | Session scan cost; tidiness | Noted in the command; tidied |

**Known limit of the race tests:** they run two requests at once and check that one wins. They cannot force the two to overlap, so they show correct behaviour but do not by themselves prove the lock is needed. The row lock and the conditional update are the guarantee.

# Staff MFA (Phase 6 WS-1, D-081 / KI-007): Milestone 1 design note

_2026-12-16. Status: **awaiting owner approval of the package.** Nothing is installed or built yet._

## Current state (verified in code)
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

## Owner decision needed
- Approve **django-otp 1.8.1** (version range `>=1.8.1,<2`).
- Optionally approve **segno** for a scannable QR code in the terminal. Without it, staff type a 32-character key into their authenticator app by hand.

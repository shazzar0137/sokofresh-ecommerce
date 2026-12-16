# 0015. Staff two-step sign-in (MFA) on the Django admin

- Status: Accepted (2026-12-16)
- Date: 2026-12-16
- Decided by: Project owner (Danny) approved django-otp 1.8.1 and segno; design by the Project Architect (Phase 6 WS-1)

## Context
D-031 requires MFA for the two staff accounts; KI-007 blocked deployment until it existed; D-081 scheduled it as its own PR in Phase 6 Stage 0.

The admin has one entrance, the password page on `SokoFreshAdminSite`. allauth's password-login and re-authentication routes are switched off, and staff cannot use SMS codes. Customers sign in through allauth headless with `HEADLESS_ONLY = True`.

## Options considered

| Option | For | Against |
|---|---|---|
| **django-otp 1.8.1** (TOTP plugin) | Built for Django admin (`OTPMiddleware`, `is_verified()`); maintained (security releases Dec 2026); tested on Django 6.0 and 6.1; TOTP replay guard and throttling; no effect on customer sign-in; one small dependency (Unlicense) | Its static recovery tokens are plain text (so we add our own hashed ones); stores the TOTP key readably |
| allauth MFA (bundled) | No new package | Its MFA step runs only in allauth login flows; `HEADLESS_ONLY` disables its pages. We would call internal modules from our own admin pages, or add MFA endpoints to the customer API |
| Build TOTP ourselves | No dependency | Security code from scratch, against the reuse-first rule |

## Decision
- **django-otp** for authenticator-app codes.
- **segno** for a terminal QR code at enrolment. It is pure Python, BSD-licensed and has no dependencies.
- **Password step:** limited per account and per IP. It does not sign the person in; it only remembers who is waiting.
- **Code page:** takes a TOTP code or a one-time recovery code, with one per-account counter plus a per-IP counter. The device row is locked while it is checked. A success signs the person in, records the device, sets the admin flag and gives an 8-hour session.
- **`has_permission`** requires staff, the admin flag and a verified second step.
- **Recovery codes:** 10 codes of 16 characters each, stored as SHA-256 hashes, each used once through a conditional update.
- **Enrolment and reset:** only `manage.py enrol_staff_mfa`, run by the owner in an interactive terminal. There is no web enrolment, and django-otp's device admin page is removed.
- **Start-up switch:** `DJANGO_ACCEPT_ADMIN_WITHOUT_MFA` and its production start-up gate are removed.

Full design and review findings: `backend/documentation/security/STAFF_MFA_DESIGN.md`.

## Consequences
- Staff need an authenticator app. A lost phone means using a recovery code, or the owner runs `--reset`.
- TOTP keys are stored readably in the database, so database backups are secrets.
- Enrolment needs shell access on the host (Phase 8: the chosen host must allow an interactive one-off command).
- Exit route: django-otp devices can be deleted and staff re-enrolled under another scheme; no customer data depends on it.

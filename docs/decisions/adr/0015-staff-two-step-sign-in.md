# 0015. Staff two-step sign-in for Django admin: emailed codes with django-otp

- Status: Accepted (2026-12-16)
- Date: 2026-12-16
- Decided by: Project owner (Danny): email codes, server-command setup, 12-hour staff sessions, build now with email at deployment; package research and design by the Backend Engineer (Phase 6 WS-1)

## Context
D-031 requires a second factor for the admin (staff) users; until now Django admin had only a password and attempt limits, and production refused to start unless the owner accepted that risk (`DJANGO_ACCEPT_ADMIN_WITHOUT_MFA`, KI-007). Customers sign in headless (phone + SMS code, `HEADLESS_ONLY = True`), and that must not change. Live SMS is out of scope (separate hardening PR), so the staff factor cannot be SMS.

## Options considered
| Option | For | Against |
|---|---|---|
| allauth's MFA (`allauth.mfa` + `secure_admin_login`) | Already a dependency | Protects only allauth's own sign-in pages; the admin protection redirects to allauth's HTML login, which `HEADLESS_ONLY` turns off. Making it work re-enables allauth's HTML password, sign-up and reset pages (undoing Phase 3/5 hardening BSEC-2, SEC-8, RSEC-3) |
| **django-otp 1.8.1** | Small (depends only on Django); tests against Django 6.1; Unlicense; active (security releases Sept–Dec 2026); admin login form and `is_verified()` built in; database-backed throttling and single-use codes; email device included | Small maintainer team; no self-service setup screens; its built-in recovery codes are stored readably |
| django-two-factor-auth | Setup wizard screens | Built on django-otp plus more packages (formtools, QR); past password-in-session advisory (fixed 2020) |
| Authenticator app (TOTP) instead of email | Stronger; no delivery dependency | Owner prefers a simpler staff experience without an app |

## Decision
**django-otp** (core + `otp_email` only; no QR library):
- Admin sign-in is the password, then a 6-digit code emailed to the staff member (5 minutes, one use, one-minute resend pause, slower retries after wrong codes). Every POST, including code entry, counts against the existing per-account limit (5 per 15 minutes) and per-IP limits; only a complete sign-in clears the account counter.
- `SokoFreshAdminSite.has_permission` requires staff, a sign-in on the admin page **and** a verified second step whose device still exists.
- One-time **recovery codes** in our own django-otp device: 17 characters (≈80 bits), stored only as SHA-256 digests, deleted on use.
- Setup, new codes and reset with `manage.py staff_mfa` on the server (owner); every run names the responsible superuser and is logged with masked phone numbers. A reset removes the devices, which ends the person's admin access in every open session.
- A staff admin sign-in lasts 12 hours (customers unchanged).
- Email uses Django 6.1 `MAILERS`. **Production refuses to start** unless email is SMTP over TLS/SSL with a real sender address; the risk-acceptance switch is removed. The provider (Resend, ADR-0007) is set up at deployment (Phase 8).

## Consequences
- Whoever controls a staff mailbox controls that person's second step: staff email accounts need their own two-step sign-in (staff guide).
- Email delivery is now needed for admin access; recovery codes cover outages.
- django-otp's email code sits readable in the database for its 5 minutes; the TOTP-style secret problem does not arise (no TOTP).
- Exit: devices are small tables; moving to another library or to TOTP later needs only re-enrolment.

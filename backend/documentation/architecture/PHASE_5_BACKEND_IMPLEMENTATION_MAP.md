# Phase 5 backend: implementation map (Stage 0 audit)

_2026-12-05. Branch `feature/phase-5-backend` from `origin/main` `12c8883` (Phase 5 plan merged after the `583a62f` baseline named in the brief; docs only). Baseline: 664 backend tests passing on `main`._

## Reuse (exists, used as is)

| Need | Existing piece |
|---|---|
| Phone sign-in by code, code expiry (5 min), 3 attempts, staff refusal | allauth 65.23.0 headless `auth/code/request` + `auth/code/confirm`; `AccountAdapter.pre_login` (staff refused), `send_verification_code_sms` (no SMS to staff, uniform responses) |
| Kenyan number rules | `apps/core/phone.py` (`normalize_kenyan_mobile`, `mask_phone`), `shared/test-fixtures/phone-numbers.json` |
| SMS abstraction | `apps/notifications/sms.py` (`send_sms`, console / in-memory / disabled backends, production refuses dev backends) |
| Outbound HTTPS (SSRF allow-list, timeouts, no redirects) | `apps/core/http.py::outbound_client` (httpx) |
| Atomic rate limit | `apps/core/public_api.py::AtomicRateThrottle` + `core.RateLimitCounter` (one `INSERT … ON CONFLICT` per request; purge in `purge_expired_cache`) |
| Problem details, 422/409/429/503 | `apps/core/exceptions.py` |
| Product / kit availability and prices | `catalogue.services` (`is_public`, `kit_pricing`, `kit_item_available`), `inventory.services` (`stock_view`, `is_available`) |
| Zone fee and free-delivery threshold | `DeliveryZone.effective_free_delivery_threshold`, `StoreSettings.current()` |
| Contract generation and drift test | drf-spectacular → `shared/contracts/openapi.yaml`; `tests/contract/test_openapi.py`; Schemathesis; `tests/contract/test_allauth_contract.py` pins allauth paths |
| Session + CSRF | Django sessions (14 days, HttpOnly, Lax), `apps/core/authentication.SessionAuthentication` (CSRF on writes) |
| Real-stack CI | `.github/workflows/real-stack-ci.yml`, `tests/end-to-end/real-stack-smoke.sh` |

## Extend

| Item | Change |
|---|---|
| `AccountAdapter` | Provision a customer account on a valid code request when sign-up is open (see decision 2), `send_unknown_account_sms` stays silent |
| `config/urls.py` | Wrap allauth's `auth/code/request` (Turnstile, SMS budget, atomic per-number/per-IP limits, then allauth); keep `auth/signup` shadowed so there is one creation path |
| `sms.py` | `AfricasTalkingSmsBackend` (httpx via `outbound_client`, sandbox/live by env, no retry after a request may have been sent) + daily budget check at send time |
| `AtomicRateThrottle` | Generalise to any scope; `anon`, `user`, `basket` scopes; replaces DRF's cache throttles (KI-024) |
| `prod.py` | Refuse missing/test Turnstile keys and missing Africa's Talking settings when that backend is selected |
| Admin | Read-only basket admin |

## New

- `apps/basket`: `Basket`, `BasketLine` (product **or** meal kit), DB constraints (one basket per user or guest token, quantity 1–99, one line per item, at most 50 lines via trigger), services with row locks, merge on sign-in (`user_logged_in`), API under `/api/v1/basket`.
- `apps/accounts/turnstile.py` (siteverify via `outbound_client`).
- Management commands `send_test_sms`, `purge_guest_baskets`.

## Decisions needing confirmation (recorded as proposals, reversible)

1. **Contract arrangement for sign-in** (brief: ask the Architect): generated OpenAPI covers the Django basket endpoints; the allauth sign-in flow is documented in `CONTRACTS.md` with paths, payloads, errors and version-pinned contract tests (`test_allauth_contract.py`). Not hand-writing allauth's schema. **Pending Architect confirmation.**
2. **How the first sign-in creates the account** (ADR-0011 item 5): allauth's code sign-in never creates accounts, and its separate sign-up endpoint answers existing numbers with an "account exists" SMS, so the frontend would have to guess which to call. Proposed: the code-request wrapper creates an unverified customer account for an unknown valid number (after Turnstile and limits), then allauth sends the code as for any account. Known and unknown numbers take exactly the same path (no enumeration). Never-verified accounts are purged after 24 h. **Pending Architect/owner confirmation.**
3. **Guest session lifetime**: sessions last 14 days (`SESSION_COOKIE_AGE`), the plan purges guest baskets idle 30 days. Proposed default: keep 14 days (a guest returning within 14 days keeps the basket). **Owner question** whether guests should keep it for 30 days (longer-lived anonymous cookie).
4. **Turnstile token transport**: header `X-Turnstile-Token` on `POST /_allauth/browser/v1/auth/code/request`, so allauth's payload is untouched.

## Risks

- allauth's own limits use the cache (not atomic): the wrapper's atomic limits are the guarantee; allauth's stay as a second layer.
- Session key rotates at sign-in: the guest basket is found through a session value, not the session key.
- Stock exposure: the basket must not reveal exact stock beyond the Phase 4 rule (only when low or when the cap is reached).
- KI-014 (client IP through the rewrite) still blocks deployment; per-IP limits are tested with direct client IPs.

## Tests

Real PostgreSQL; respx for Africa's Talking and Turnstile; thread-parallel tests for every atomic scope and the SMS budget; merge scenarios; Schemathesis on the new endpoints; real-stack smoke extended for sign-in and basket under production settings.

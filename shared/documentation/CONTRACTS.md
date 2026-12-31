# API contract: how frontend and backend share it

_Created 2026-11-26 (Phase 3, Backend). For the Frontend conversation and the Project Architect._

## The file

`shared/contracts/openapi.yaml` is the API contract (OpenAPI 3.0.3). It is **generated** from the Django code by drf-spectacular and **must not be edited by hand** (ADR-0004, 0011).

## Flow

1. Backend changes an endpoint and regenerates the file (command in `backend/documentation/api/API.md`).
2. The backend test suite fails if the committed file is out of date (drift check).
3. Frontend regenerates TypeScript types from the file with openapi-typescript (ADR-0009) and calls the API with openapi-fetch. A contract change shows up as type errors.
4. Endpoints not built yet are mocked with MSW, shaped from the same file.
5. Breaking changes need `/api/v2/` and Architect approval.

## What the contract contains today (v0.5.1, 2026-12-31: v0.5.0 built)

> **v0.5.1** (Phase 7 B1, 2026-12-31, text only; the Coordinator acknowledges in the B1 PR): `POST /orders/{reference}/payments` is built, so its **501** answer and the "until B1" wording are removed; the refund sentence follows the owner's D-107. No path, field, status, code or success shape changed.
>
> **v0.5.0 AGREED** at `e9a79a0` (Phase 7 K1, Coordinator 2026-12-30, D-105): payments and O-14. One new endpoint, `POST /api/v1/orders/{reference}/payments`, answers **501** until B1 builds it; orders gain payment fields. See "Phase 7: contract v0.5.0" below.
>
> **v0.4.2** (2026-12-23) changes texts only; see the change log.
>
> **v0.4.1** (Architect decision D-099, 2026-12-18; v0.4.0 agreed 2026-12-17). Every checkout endpoint is built; the 501 entries are removed. See the change log. Everything listed here under v0.3.3 is unchanged.


- `GET /api/v1/health` (Phase 3).
- Public catalogue and store (Phase 4, read-only, no sign-in): `GET /api/v1/categories`, `/products`, `/products/{slug}`, `/meal-kits`, `/meal-kits/{slug}`, `/store-settings`, `/delivery-zones`. Details: `backend/documentation/api/API.md`.
- Server basket (Phase 5, guests and customers): `GET /api/v1/basket`, `POST /api/v1/basket/lines`, `PATCH|DELETE /api/v1/basket/lines/{line_id}`, `PUT /api/v1/basket/zone`, `POST /api/v1/basket/review`. Points F-21 to F-33 below.
- `ProblemDetail` and `FieldError` schemas: every operation documents `4XX` and `5XX` responses as `application/problem+json`; basket operations also list their specific statuses (403, 404, 409, 422, 429) with examples. `ProblemDetail.max_quantity` appears on `insufficient_stock` and `quantity_limit`.
- **v0.4.x (Phase 6):** `GET|POST /api/v1/addresses`, `PATCH|DELETE /api/v1/addresses/{address_id}`, `POST /api/v1/delivery/quote`, `GET /api/v1/delivery/slots`, `GET|POST /api/v1/orders`, `GET /api/v1/orders/{reference}`; `store-settings.payment_hold_minutes`; new problem codes and `ProblemDetail.totals`, `.lines`, `.pin_county`, `.limit`, `.open_orders`.
- **v0.5.0 (Phase 7, draft):** `POST /api/v1/orders/{reference}/payments` (501 until B1); `Order.payments`, `.payment_status`, `.payment_attempts_left`, `.payment_instructions`; `OrderSummary.payment_status`; order status `awaiting_verification`; `PaymentStatusEnum`; five payment problem codes; `items_not_merged[].quantity` (O-14).
- **Not in the file:** the allauth sign-in endpoints. They are documented below ("Sign-in flow, Phase 5") and pinned by tests (arrangement S-0).

## Points for the Frontend (agree or raise)

| # | Point | Detail |
|---|---|---|
| F-1 | Error format | RFC 9457 with a stable `code` (published as an **enum** in the contract, so it becomes a TypeScript union) and a flat `errors` list (dotted field paths, `null` for whole-request errors). Validation errors are **422**; not signed in is **401**; CSRF problems are `csrf_failed`. See `backend/documentation/api/API.md` |
| F-2 | Sign-in endpoints are not in this file | They are allauth headless (`/_allauth/browser/v1/…`), documented by allauth. Errors there use allauth's format |
| F-3 | Phone numbers to allauth must be E.164 | allauth rejects `07…` forms (`invalid_phone`); the frontend normaliser (FE-32) converts first. The shared list `shared/test-fixtures/phone-numbers.json` defines accepted inputs and their E.164 results for both test suites |
| F-4 | Login codes | 6 digits, valid 5 minutes, 3 attempts; over the request limit allauth returns 400 `too_many_login_attempts` |
| F-5 | No trailing slashes on `/api/v1/` paths | e.g. `/api/v1/health` |
| F-7 | Sign-up, staff, phone change | Sign-up is closed until Phase 5 (403 for every number). Staff accounts cannot sign in with a code. `…/account/phone` is not available (404) |
| F-6 | CSRF | Get the `csrftoken` cookie from `GET /_allauth/browser/v1/config` and send it as `X-CSRFToken` on every POST/PUT/PATCH/DELETE (same-origin via Next.js rewrites, ADR-0011 item 3) |

## Frontend response (2026-11-27, Phase 3 frontend)

| # | Frontend position | Where |
|---|---|---|
| F-1 | **Agreed and implemented.** Errors parsed as RFC 9457 with a runtime shape check; code switches on `code`; the enum becomes a TypeScript union, and the frontend's message table is typed `Record<code, string>`, so a new code is a compile error until it has wording. Unknown codes at runtime fall back to `error` | `frontend/src/api/errors.ts` |
| F-2 | **Noted.** allauth endpoints are called through the same-origin rewrite; their error format will be handled separately when sign-in is built (Phase 5) | `frontend/next.config.ts` |
| F-3 | **Agreed and implemented.** `normaliseKenyanMobile()` converts 07…/01…/254…/+254… to E.164 before calling allauth; tested against `shared/test-fixtures/phone-numbers.json` | `frontend/src/utils/phone.ts`, `frontend/tests/unit/phone.test.ts` |
| F-4 | **Noted** for the sign-in UI (Phase 5): 6-digit code, 5 minutes, 3 attempts, `too_many_login_attempts` | — |
| F-5 | **Agreed.** Rewrites forward paths unchanged, without adding slashes | `frontend/next.config.ts` |
| F-6 | **Agreed and implemented.** `X-CSRFToken` on POST/PUT/PATCH/DELETE from the `csrftoken` cookie; one bootstrap `GET /_allauth/browser/v1/config` if the cookie is missing | `frontend/src/api/csrf.ts`, `frontend/tests/integration/api-client.test.ts` |
| F-7 | **Noted** (sign-up closed until Phase 5; staff cannot use codes; no phone change) | — |

**New point for the backend (F-8), observed with a stub backend:** through the Next.js rewrite Django receives `Host` = its own host (`BACKEND_ORIGIN`), the browser's `Origin` unchanged, and `X-Forwarded-Host` = the storefront host. Production settings therefore need `DJANGO_ALLOWED_HOSTS` to include the backend's internal host name and `DJANGO_CSRF_TRUSTED_ORIGINS` to include the storefront origin. Development defaults (`localhost:3000`) already work. **Backend status (2026-11-27, integration review INT-1):** production settings now refuse to start without `DJANGO_CSRF_TRUSTED_ORIGINS` (https storefront origins only). Tested three ways: the refusal cases (`backend/tests/integration/test_settings.py`); Django's CSRF and host checks run with the real `prod.py` on a rewrite-shaped request (`backend/tests/security/test_rewrite_csrf.py`); and real Django (production settings) behind a real `next start` in CI (`tests/end-to-end/real-stack-smoke.sh`, `.github/workflows/real-stack-ci.yml`), which also pins the allauth paths, cookie and header names the frontend uses (`backend/tests/contract/test_allauth_contract.py` checks them against `frontend/src/api/csrf.ts`). Also (security review SEC-1, **KI-014, deployment blocker**): the rewrite neither adds the client IP to `X-Forwarded-For` nor removes client-sent `X-Forwarded-For` / `X-Forwarded-Proto`, so the trusted-proxy count, per-IP rate limits and `SECURE_PROXY_SSL_HEADER` must be designed for the real proxy chain and tested before deployment.

## Phase 4 points for the Frontend (backend, 2026-11-30)

| # | Point | Detail |
|---|---|---|
| F-9 | Server-rendered pages and the throttle (KI-022) | Public catalogue endpoints have their own per-IP limit (`catalogue`, default **600/min**, `DJANGO_THROTTLE_CATALOGUE`) instead of the 120/min anonymous limit, send no cookies, and return `Cache-Control: public, max-age=30`. **Frontend request:** cache server-side fetches of these endpoints for 30 s (e.g. `fetch(..., { next: { revalidate: 30 } })`), so many visitors cause few Django calls. Still open (owner/Architect, with KI-014): HTTPS for server-to-server calls (an `http://` `BACKEND_ORIGIN` gets Django's HTTPS redirect in production) |
| F-10 | Stock is a status, not a number | `stock.status` is `in_stock` / `low` / `out_of_stock`; `stock.quantity_left` is a number **only** when `low` ("Only 9 left today"), otherwise `null`. Map to the card **by status**, never by `quantity_left` alone (`null <= 0` is true in JavaScript): `out_of_stock` → `stockRemaining = 0`; `low` → `stockRemaining = quantity_left`, `stockIsLow = true`; `in_stock` → any positive number (e.g. 999) with `stockIsLow = false` — or let the card take the `Stock` object directly. Out-of-stock products are listed (disable "Add") |
| F-11 | Prices and discounts come from the backend | `price_kes`, `compare_at_price_kes`, `discount_percent` (rounded down), kits' `separate_total_kes` and `saving_kes` (null when not positive). Do not recompute them |
| F-12 | Optional text is `null`, not `""` | e.g. `name_sw`, `origin_label`, `tile_tone`, `image`, `source`, store contacts, `announcement` (null when switched off) |
| F-13 | `tile_tone` | One of the 15 design tile colours (same names as `TILE_TONES` in `product-card.tsx`) or `null` (use your default) |
| F-14 | Images | `image` / `images[]`: `{url, alt_text, width, height}`. `url` is absolute. In development it is `http://localhost:8000/media/...` (add it to `next/image` remote patterns); production URLs come from object storage (KI-023). Meal-kit images have `width`/`height` null |
| F-15 | Demo data | `is_demo: true` on products, meal kits and zones made by the demo seed command: their prices, stock and fees are samples. Show a "demo data" note when any is present (`demo-data-banner.tsx`) |
| F-16 | Lists | `categories` and `delivery-zones` return plain arrays (short lists, not paginated). `products` and `meal-kits` are paginated: `page` (whole number ≥ 1) and `page_size` (1–100); malformed values are **422**, a page past the end is **404**. `next`/`previous` are **relative** links (`/api/v1/products?page=3`) or `null` |
| F-17 | Search and filters | `GET /products?q=&category=&ordering=`: `q` (2–100 characters; send nothing, not 1 letter, while the box is nearly empty) searches English and Swahili product **and category** names; words of 4+ letters tolerate small typos ("sukma"); `category` is a slug (unknown → empty list); `ordering` is `featured` (default; best match first when searching), `price`, `-price`, `name`. Bad values → 422 with the field in `errors` |
| F-19 | Kits never show hidden products | A kit that contains a hidden product is not returned at all (404 on its detail). `items[].is_available: false` therefore always means "not enough stock now" |
| F-20 | Errors to handle | 503 `service_unavailable` (with `Retry-After`) when the database is briefly unavailable; 429 `rate_limited` with `Retry-After` |
| F-18 | Free delivery per zone | `delivery-zones[].free_delivery_threshold_kes` is already the effective value (zone's own, else the store default, else `null` = none) |


## Frontend response (2026-11-30, Phase 4 frontend)

| # | Response | Where |
|---|---|---|
| F-9 | **Agreed and implemented.** Every server-side catalogue read is a Next.js cache function shared by all visitors for 30 s (`cacheLife` stale/revalidate 30 s); a failed call is kept for about 1 s only, so the next request retries. The server client sends no cookies. **Still open (KI-022):** with production Django settings, server-to-server calls to an `http://` `BACKEND_ORIGIN` are redirected to HTTPS and fail; the browser path works only behind an edge that sets `X-Forwarded-Proto`. **Resolved 2026-12-02 (D-061):** the server client sends `X-Forwarded-Proto: https` and the shared `X-SokoFresh-Storefront-Key` header (server-only `STOREFRONT_SERVER_KEY` = Django `DJANGO_STOREFRONT_SERVER_KEY`); Django gives keyed calls their own `catalogue_storefront` limit (default 6000/min). Note (review PERF-1): Next.js's built-in production cache handler does not serve stale entries while it refreshes, so after 30 s the next visitor waits for Django | `frontend/src/features/catalogue/server/catalogue-api.ts` |
| F-10 | **Agreed and implemented** by status: `out_of_stock` → "Sold out", Add disabled; `low` → "Only N left" (or "Only a few left" when `quantity_left` is null); `in_stock` → no note. An unknown status is treated as out of stock | `features/catalogue/mappers.ts` (`mapStock`), `components/products/product-labels.tsx` |
| F-11 | **Agreed.** Prices, discounts, `separate_total_kes` and `saving_kes` are shown as sent, never recalculated. The mapper drops what would mislead: a product or kit with a non-positive or non-integer price is not listed; an old price not higher than the price, or a discount outside 1–99, is not shown; a kit comparison is shown only when `saving_kes` is positive | `mappers.ts` |
| F-12 | **Agreed.** `null` and blank strings are treated the same | `mappers.ts` (`text()`) |
| F-13 | **Agreed.** Unknown or null tones fall back to a per-category default | `mappers.ts`, `frontend/src/features/catalogue/tile-tones.ts` (path corrected 2026-12-02, review PERF-10) |
| F-14 | **Agreed.** Images go through `next/image`; allowed origins come from `MEDIA_ORIGINS` (production, KI-023) plus the local backend in development; any other URL is dropped (tile shown instead). Kit images with null sizes use `fill` | `src/config/media-origins.ts`, `next.config.ts` |
| F-15 | **Agreed.** A site-wide "Demo data" note appears when products, kits or zones on the home page carry `is_demo: true`; since 2026-12-02 each demo product and kit card also says "Sample price (demo data)" (review ARC-3/API-1) | `components/common/demo-data-banner.tsx` |
| F-16 | **Agreed.** `page`/`page_size` are validated before sending; a 404 for a page past the end shows "That page doesn't exist" with a first-page link. `next`/`previous` are not used (page links are built from the shop's own address) | `features/catalogue/shop-params.ts`, `shop-results.tsx` |
| F-17 | **Agreed.** `q` is cleaned (control characters removed, 100-character limit) and sent only from 2 characters; a 1-character search shows a hint and all products. Category slugs and `ordering` are validated; unknown categories show "We couldn't find that category" | `shop-params.ts` |
| F-18 | **Agreed.** The zone's value is shown as is ("Delivery KES 150, free from KES 1,500"). The header promises the store-wide threshold only when every paid zone has that same threshold (review ARC-2/API-2, 2026-12-02) | `features/delivery/delivery-messages.ts` |
| F-19 | **Agreed.** An item with `is_available: false` is named in the kit ("Ripe bananas is sold out") and the kit cannot be added | `components/meal-kits/meal-kit-card.tsx` |
| F-20 | **Agreed.** 503, 429 and network failures show the shared friendly wording per section; the rest of the page keeps working (status 200) | `features/catalogue/server/load.ts` |

### Frontend requests to the backend (Phase 4 reviews; proposals, not changes)

| # | Request | Why |
|---|---|---|
| FB-1 | Declare `minimum: 1` (or 0) on `price_kes`, `compare_at_price_kes`, `separate_total_kes`, `saving_kes`, `fee_kes` in the contract, if the model already enforces it | The contract currently allows negative prices; the frontend mapper is the only guard (found by the runtime contract test, QA-4) |
| FB-2 | A store-level demo flag (e.g. `store-settings.is_demo` or a count of demo records) | The frontend now infers demo data from delivery zones only (ARC-3, PERF-4) |
| FB-3 | The seed's staff announcement ("Demo data: prices and stock are samples.") duplicates the frontend's demo notice | Two demo lines in the header (UX-2) |
| FB-4 | For search suggestions, rank name matches above category matches (or a `fields=name` option) | "nya" suggests tea and fish via "Kenya" and "Nyama" (UX-6) |
| FB-5 | A language for kit names, or `name_sw` filled when the name is Swahili | Screen readers read "Ugali na sukuma" with English pronunciation (A11Y-5) |

### Backend answers (Phase 5 backend, 2026-12-05, contract v0.3.1)

| # | Answer | Where |
|---|---|---|
| FB-1 | **Done.** `minimum` added for read-only money fields, matching the database rules: `price_kes` ≥ 1 (products, kits, kit products), `compare_at_price_kes` ≥ 2 (always above the price), `separate_total_kes` ≥ 0, `saving_kes` ≥ 1 when not null, zone `fee_kes` ≥ 0, `free_delivery_threshold_kes` ≥ 1 when not null (zones and store settings). Basket money fields already had them | `backend/apps/core/openapi.py` (`KES_MINIMUMS`) |
| FB-2 | **Done.** New field `store-settings.has_demo_data` (boolean, always present): true while any demo-seed product, meal kit or delivery area is on sale; false after `seed_demo_catalogue --remove` | `apps/store/serializers.py`; the mock fixture got `has_demo_data: false` so the generated types still match |
| FB-3 | **Done.** The seed no longer sets an announcement; `--remove` still clears the one older seeds set | `seed_demo_catalogue` |
| FB-4 | **Done (ranking only, same results).** A name that *starts* with the search, or has a word that does, ranks first ("nya": Nyanya), then the search inside a name ("Kenya tea"), then a matching category ("Nyama"), then spelling look-alikes. No `fields=name` option was needed | `apps/catalogue/selectors.py` |
| FB-5 | **No API change; proposal for the Frontend.** Kit names are dish names used as-is in both languages, so the backend cannot say which language a name is in, and adding a language field would be a new business rule (owner's call). The kits already have `name_sw` filled. Suggestion: render kit names with `lang="sw"` (they are Swahili dish names in the design); if the owner wants per-kit languages, the backend can add a field later | — |

### Backend answers to FB-6 … FB-8 (Stage A, 2026-12-08)

| # | Answer | Where |
|---|---|---|
| FB-6 | **Done (BE-1).** `apps.notifications.sms.CiFileSmsBackend` appends each message (masked number + text) to `SMS_CI_OUTBOX_FILE`, a private file (0600, in a 0700 folder, no symlinks) under the job's `$RUNNER_TEMP`; nothing is printed or uploaded. Production settings refuse it unless `DJANGO_ALLOW_CI_SIMULATED_SMS=true` on a CI runner (`CI=true`) with Cloudflare's test keys and no Africa's Talking credentials; the flag alone next to any other backend is refused. Real-stack CI sets it and `E2E_SMS_LOG` to the same file, and the smoke script now signs in, checks the merge, signs out and signs in again | `sms.py`, `prod.py`, `real-stack-ci.yml`, `real-stack-smoke.sh` |
| FB-7 | **Not in this PR (Stage A BE-5, before deployment, together with KI-014).** Planned: a data-free, non-HttpOnly "has basket" hint cookie set on the first write and cleared when the basket is emptied or deleted | — |
| FB-8 | **Done (BE-4, v0.3.3).** `items_not_merged` entries are `{kind, slug, name_en, name_sw}` | `apps/basket/services.py`, `serializers.py` |

## Phase 5: sign-in flow and basket (backend, 2026-12-05)

Contract v0.3.0 (v0.3.1 adds FB-1 and FB-2, v0.3.2 and v0.3.3 later changes; see "Contract changes after publication"). The frontend can build against MSW mocks from these points now; the backend implementation follows on `feature/phase-5-backend`. Any later change is a new contract commit announced here.

### S-0: where the sign-in contract lives (pending Architect confirmation)

The basket endpoints are Django/DRF, so they are in the generated `openapi.yaml`. The sign-in endpoints are **allauth headless**: their OpenAPI is generated by allauth, not by us, and copying it by hand would drift. Proposed (the brief's recommended approach): keep F-2 — **sign-in is documented here**, with every path, payload and error the frontend uses, and pinned by backend tests against the installed allauth version (`backend/tests/contract/test_allauth_contract.py`, extended in Phase 5). **Status: proposed by the backend, awaiting the Project Architect.** Nothing below changes if the Architect prefers another arrangement for the documentation only.

### Sign-in flow (allauth 65.23.0 headless, browser client, same origin)

All paths under `/_allauth/browser/v1/`. Every POST/DELETE needs `X-CSRFToken` (F-6). Responses use **allauth's format** (`{"status", "data", "meta"}` or `{"status", "errors": [{"message", "code", "param"}]}`), not ProblemDetail.

| Step | Request | Success | Errors |
|---|---|---|---|
| 0. Session | `GET auth/session` | 200 `{"data": {"user": …}, "meta": {"is_authenticated": true}}` when signed in | 401 `{"data": {"flows": [...]}, "meta": {"is_authenticated": false}}` when not (normal, not an error) |
| 1. Ask for a code | `POST auth/code/request` `{"phone": "+254712345678"}` **plus header `X-Turnstile-Token: <token from the Turnstile widget>`** | **401** with `flows` containing `{"id": "login_by_code", "is_pending": true}` — this means "code sent, show the code step". The same answer for every valid number, with or without an account (no enumeration) | 400 `invalid_phone` (`param: phone`); 400 `too_many_login_attempts` (allauth's per-number/per-IP limit); **400 `turnstile_failed`** (missing, wrong, expired or unverifiable token — show the widget again); **429 `too_many_requests`** (our atomic per-number / per-IP limit, `Retry-After` header); **503 `sms_unavailable`** (daily SMS budget used up, or SMS provider down: "We can't send codes right now. Please try again later.") |
| 2. Enter the code | `POST auth/code/confirm` `{"code": "123456"}` | 200 with `data.user` and `meta.is_authenticated: true`; session cookie set. **The first successful code creates the customer account** (S-1). **The guest basket is merged** (F-30) | 400 `incorrect_code` (`param: code`; 3 attempts per code); 409 when there is no pending code (start again at step 1); staff numbers never get a code, and confirming one is refused with allauth's normal 401 "not signed in" answer (corrected 2026-12-05, see below) |
| 3. Sign out | `DELETE auth/session` | 401 with `meta.is_authenticated: false` (allauth's normal answer) | — |

- **Phone**: E.164 Kenyan mobile only (F-3); the frontend normalises first.
- **Codes**: 6 digits, valid 5 minutes, 3 wrong attempts, then request a new code (F-4). `autocomplete="one-time-code"`.
- **After step 2** the CSRF token rotates: read the `csrftoken` cookie again before the next write.
- **S-1 (proposed, awaiting Architect/owner):** a code request for a valid number with no account creates an **unverified** customer account first (only after Turnstile and the limits pass), so allauth sends a code exactly as for an existing account. The account is verified by the first correct code. Accounts never verified are deleted after 24 hours. allauth's separate `auth/signup` endpoint stays disabled (404), so there is one way in. `auth/code/resend`, `auth/phone/verify` and `auth/phone/verify/resend` are disabled too (404): to resend, repeat step 1 (it counts against the same limits).
- **Turnstile (F-34)**: widget on the phone step; the token goes in the `X-Turnstile-Token` header of step 1 only. Development and CI use Cloudflare's test site key `1x00000000000000000000AA` (always passes). The storefront CSP needs `https://challenges.cloudflare.com` in `script-src` and `frame-src` (frontend decision, KI-015).

### Example error bodies (as the backend sends them)

Sign-in (`POST /_allauth/browser/v1/auth/code/request`, allauth's error format):

```json
HTTP 400
{"status": 400, "errors": [{"message": "Please confirm you are not a robot and try again.", "code": "turnstile_failed"}]}

HTTP 429   Retry-After: 571
{"status": 429, "errors": [{"message": "Too many codes for this number. Try again later.", "code": "too_many_requests"}]}

HTTP 503
{"status": 503, "errors": [{"message": "We can't send codes right now. Please try again later.", "code": "sms_unavailable"}]}
```

Basket (RFC 9457 problem details, `application/problem+json`; captured from the test client):

```json
HTTP 409   POST /api/v1/basket/lines {"product": "sukuma-wiki", "quantity": 4}
{"type": "about:blank", "title": "Not enough stock", "status": 409, "detail": "Only 3 can be added now.",
 "code": "insufficient_stock", "errors": [], "max_quantity": 3}

HTTP 403   (write without X-CSRFToken)
{"type": "about:blank", "title": "Security token missing or invalid", "status": 403,
 "detail": "CSRF token missing or incorrect.", "code": "csrf_failed", "errors": []}
```

### Contract changes after publication

Oldest first. Each later change to a published contract is announced here.

| Date | Change | Why |
|---|---|---|
| 2026-12-05 | Step 2 staff error: **401** (allauth's "not signed in"), not 403 `staff_code_login_not_allowed` | The 403 was copied from the adapter; allauth headless turns that refusal into its normal 401 (pinned by `test_staff_code_confirm_is_refused_even_with_a_valid_code`). Staff never receive a code anyway |
| 2026-12-05 | `auth/code/resend`, `auth/phone/verify`, `auth/phone/verify/resend` listed as **404** | Stated explicitly; resend = repeat step 1 |
| 2026-12-05 | **v0.3.1**: `minimum` on catalogue, zone and store-settings money fields (FB-1); new required `store-settings.has_demo_data` (FB-2) | Phase 4 frontend requests; additive, no field removed or renamed |
| 2026-12-05 | Step 1 per-number limit is answered by **429 `too_many_requests`** with `Retry-After` (3 per 10 minutes, 10 per day, 30 per minute per IP) before allauth's own limit | Already in the error list; the values are now fixed. allauth's 400 `too_many_login_attempts` remains possible but should not normally appear |
| 2026-12-05 | After the security review: the 30/min per-IP limit counts only requests that passed Turnstile (a separate 300/min cap applies before Turnstile); when no SMS provider is switched on, step 1 answers **503 `sms_unavailable` for every valid number** (staff and deactivated numbers included). Codes and statuses unchanged | Shared carrier IPs (SEC-P5-5); no way to tell staff numbers apart by status (SEC-P5-2) |
| 2026-12-05 | `limited_stock.available_quantity` can be **0** on an available line: the product is in stock but earlier lines in the basket use it (lines are served in basket order). Such a line counts 0 in the totals and still shows `price_changed`. `unavailable`/`out_of_stock` now means the shop really has none | Re-review L-2 (totals and warnings agree) |
| 2026-12-05 | F-32 corrected: changing a quantity does **not** clear `price_changed`; only `POST /basket/review` does | The published text contradicted the code and its tests (adversarial ADV-5; code fixed earlier for review M1) |
| 2026-12-05 | **v0.3.2**: `basket_merged` warning gains `items_not_merged` (list of slugs, null on other warnings) | Unmerged guest items are named, not just counted (adversarial ADV-10); additive |
| 2026-12-05 | `auth/reauthenticate/code/request`, `/confirm`, `/resend` → **404** | Not used by SokoFresh; they sent SMS without Turnstile or our limits (adversarial ADV-6) |
| 2026-12-05 | One address may request at most **50 codes per day** (429 `too_many_requests`) | Its share of the daily SMS budget (adversarial ADV-2) |
| 2026-12-08 | **v0.3.3** (Stage A BE-3, BE-4): `insufficient_stock.max_quantity` and `limited_stock.available_quantity` give an exact number **only when every product involved is sold out or at/below its low-stock number**; otherwise (including a kit with one part sold out and another plentiful, or stock used up by other lines) `max_quantity` is absent and `available_quantity` is `null` (D-079, same rule as the catalogue's `quantity_left`). `items_not_merged` entries change from slugs to objects `{kind, slug, name_en, name_sw}` (FB-8) | Owner decision D-079 (KI-031); FB-8. **Breaking for `items_not_merged`**: regenerate types (Stage A FE-3) |
| 2026-12-08 | Guest basket lifetime: **30 days since the last basket change** (D-078). Every successful guest basket write sets the session to end 30 days later (an absolute date, so failed writes and other session changes do not extend it); signing in returns to the normal signed-in lifetime (14 days); `purge_guest_baskets` deletes guest baskets unchanged for 30 days | Owner decision D-078 (Stage A BE-2) |
| 2026-12-08 | F-31 wording: an inactive zone is "ignored with a warning", not cleared | Architect decision (Stage A BE-12); behaviour unchanged |
| 2026-12-09 | F-30 merge rule made exact: every combined or moved line is capped at the stock left after the customer's other lines (kits count their items) and at 99; the larger quantity is kept **only when the item is sold out**; `quantity_capped` counts exactly the lines that were lowered. No schema change | Stage B R-1 (a merge could leave a line above stock) |
| 2026-12-09 | Merge, second round (re-review SB-1): "sold out" means the shop has none at all. When the item is in stock but the customer's other lines use all of it, a combined line keeps the customer's own quantity (never raised) and a guest-only line is not moved and is listed in `items_not_merged` (meaning widened from "basket full" only). No schema change | The basket could still ask for more than stock after a merge (kit overlap: demand 45 at stock 40). **Architect to confirm this definition** |
| 2026-12-09 | `PATCH /basket/lines/{id}` error examples: 409 is only `insufficient_stock` or `item_unavailable` (above 99 is a 422 validation error, never 409 `quantity_limit`). Examples only, schema unchanged (v0.3.3) | Stage B R-5 (ADV-4) |
| 2026-12-17 | Basket merge (RB-1): moved guest lines join **after** the customer's own lines (`created_at` = merge time), so they never take stock the customer's lines are counted on. Line order in `GET /basket` changes accordingly; no schema change | Phase 5 review RB-1 (Phase 6 WS-3 Milestone 1) |
| 2026-12-17 | **v0.4.0 DRAFT** published (not agreed): checkout endpoints answering 501 until built; additive `store-settings.payment_hold_minutes` (required) and new problem codes. See "Phase 6: contract v0.4.0" | Plan §6; for Architect review and owner approval |
| 2026-12-22 | **v0.4.1** (no path, field or success shape changed; one version for the frontend). (1) Every v0.4.0 endpoint is built (WS-3 Milestones 3, 5, 7), so **501 `not_implemented`** is removed from all nine checkout operations; `not_implemented` stays in the `ProblemDetail.code` enum, unused (exhaustive maps such as `errors.ts` keep compiling). (2) **C-5 quote**: the generated file gains the agreed **400 `basket_empty`** (CD-9), and **422 `address_outside_zone`** (+`pin_county`) when the saved pin no longer fits its zone: the quote re-checks it exactly as placement does (**CD-10 accepted**, KI-040). (3) **C-7**: new **409 `too_many_open_orders`** with `limit` and `open_orders` (and `totals`, like every 409), first among the 409s; a customer may have at most `max_open_orders` open orders (store setting, default 5, 1–20; not in `store-settings`). New problem code; `ProblemDetail` gains optional `limit` and `open_orders`. (4) Documented behaviour, no shape change: `slot_unavailable` is checked before `slot_full`; the fast ETA is the zone's estimate raised to the Google Routes drive time when longer; the quote, basket writes and catalogue reads first return overdue unpaid holds (D-098). Regenerate types; frontend shows `too_many_open_orders` with a link to the order list and handles `address_outside_zone` on the quote step as at placement | Architect decision D-099 (WS-5, 2026-12-18); owner decisions D-098; built in WS-3 PR #17; frontend (WS-4) to acknowledge |
| 2026-12-23 | **v0.4.2** (text only: no path, field, status the server sends or success shape changed). (1) **C-8 order list**: the file now lists the **404 `not_found`** that a page past the last one already answered. (2) **C-7**: the example and text of 409 `too_many_open_orders` say "wait for one to be delivered or cancelled" (customers cannot cancel an order themselves in Phase 6). (3) A NUL character in an order reference is 404 and in the slot `zone` 422, as documented for any other wrong value (both answered 500). (4) The client rule for the key now says what the storefront does: the next press of an unchanged request repeats the key while the outcome is unknown. | Phase 6 integration review (WS-5) |
| 2026-12-31 | **v0.5.1** (text only): P-1 built in B1, so its **501 `not_implemented`** answer and the "answers 501 until B1" wording are removed (`not_implemented` stays in the code enum, unused, as in v0.4.1); the refund sentence now states D-107 (before a refund the owner confirms the payer's number with the customer and checks its M-Pesa name). Two staff-side rows of the payment table are corrected to what the database allows (B1 reviews): reopening while another code waits is refused (one waiting code per order); a move goes only to the same customer's order with no code waiting, late or found. No path, field, status, code or success shape changed. Regenerate types; no frontend code change expected | Phase 7 B1 (PR on `feature/phase-7-payments`); Coordinator acknowledges |
| 2026-12-30 | **v0.5.0 AGREED** at `e9a79a0` by the Coordinator (D-105) after gate round 1's six changes; PD-1 to PD-10 accepted. Owner's OW-1 answer recorded as D-107 (staff procedure, no API change). No shape change after `e9a79a0` | Coordinator gate (plan §9); frontend checked it in F0 (report §7) |
| 2026-12-25 | **v0.5.0 DRAFT** published (not agreed): Phase 7 payments and O-14. New `POST /orders/{reference}/payments` (Idempotency-Key, answers 501 until B1); additive, required order fields `payments`, `payment_status`, `payment_attempts_left`, `payment_instructions` and summary field `payment_status`; order status `awaiting_verification` (enum value added: exhaustive maps must add it); `PaymentStatusEnum`; problem codes `payment_not_expected`, `order_already_paid`, `payment_pending`, `payment_attempts_exhausted`, `mpesa_code_used`; `basket_merged.items_not_merged[].quantity` (required, O-14, sent from this version). No path, field or success shape of v0.4.2 removed or renamed. See "Phase 7: contract v0.5.0" | Plan §3, §9 (K1); for the Coordinator's contract gate |
| 2026-12-17 | **v0.4.0 AGREED** (Architect review of `8713e35`, owner agrees; CD-1…CD-9 accepted). Folded in: quote body component renamed `QuoteAddressRequest` (was `DeliveryQuoteRequestRequest`); per-customer limits on address saves/changes (20 per hour) and the quote (60 per hour), 429 `rate_limited`; `GET /orders/{reference}` reads the reference case-insensitively, ignoring surrounding spaces; a generated reference that collides is regenerated (database unique constraint). Endpoints still answer 501 until built | Architect review, owner approval |

### Basket points for the Frontend (F-21 … F-33)

| # | Point | Detail |
|---|---|---|
| F-21 | One basket per visitor, kept on the server | Guests: tied to the Django session cookie (HttpOnly, SameSite=Lax, 14 days, question open with the owner whether guests keep it 30 days). Signed in: one basket per customer, kept indefinitely. The browser keeps **no** basket copy except TanStack Query's cache |
| F-22 | Every endpoint returns the **whole basket** | `Basket` schema. Replace the query data with the response; no extra GET needed after a write |
| F-23 | Reads never create a basket | `GET /basket` for a visitor without one returns an empty basket (`lines: []`, `updated_at: null`) |
| F-24 | Writes need CSRF, also for guests | `X-CSRFToken` on POST/PATCH/PUT/DELETE. Missing/wrong → 403 `csrf_failed`. The first guest write creates the session (a `sessionid` cookie appears) |
| F-25 | Adding | `POST /basket/lines` `{"product": "<slug>"}` or `{"meal_kit": "<slug>"}`, optional `quantity` (1–99, default 1). Adds to the existing line for that item. Unknown and hidden items both → 409 `item_unavailable` |
| F-26 | Limits | Up to **99** of one item (409 `quantity_limit`, `max_quantity: 99`); never more than stock allows, **counting every line** (a product line and a kit containing that product share stock) → 409 `insufficient_stock`, with `max_quantity` **only when every product involved is sold out (0) or at/below its low-stock number** (D-079, v0.3.3); otherwise no number: show "we don't have that many"; at most **50** different items → 409 `basket_full`. Body validation → 422 |
| F-27 | Changing / removing | `PATCH /basket/lines/{id}` `{"quantity": n}` (1–99). Lowering always works, even for an unavailable item; raising is checked like adding. `DELETE /basket/lines/{id}` removes. Unknown id → 404 |
| F-28 | Line state | `is_available` and `warnings[]`: `unavailable` (`reason`: `not_sold` = hidden by the shop, or `out_of_stock`), `limited_stock` (`available_quantity`: the number only at/below the low-stock number, else `null`; D-079, v0.3.3), `price_changed` (`previous_price_kes`, `price_kes`). Lines are **never removed silently**; the customer decides. `counted_quantity` is what the totals use (0 when unavailable, capped at stock when limited; note this, and line totals, reflect what can be bought even when the warning gives no number: accepted residual of D-079, KI-031) |
| F-29 | Totals come from the backend | `unit_price_kes`, `line_total_kes`, `kit_saving_kes`, `subtotal_kes`, `kit_savings_kes`, `item_count` (badge = sum of quantities), `delivery`, `total_kes`. Show them as given; never add them up yourself |
| F-30 | Merge at sign-in (D-064) | After step 2 of sign-in the guest basket is **combined** into the customer's basket: same item → quantities added, each combined or moved line capped at the stock left after the customer's other lines (kits count their items) and at 99, keeping the larger quantity only when the shop has none at all (sold out: shown unavailable, not counted). If the item is in stock but the customer's other lines already use all of it, a combined line keeps the customer's own quantity and a guest-only line is **not moved** (listed in `items_not_merged`). Other items move across up to 50 lines; the zone of the most recently changed basket wins. The next `GET /basket` carries one basket warning `basket_merged` with `lines_added`, `lines_combined`, `quantity_capped`, `lines_not_merged` and `items_not_merged` (the guest items not moved: basket full, or no stock left after the customer's other lines; each `{kind, slug, name_en, name_sw}`; v0.3.3). Refetch the basket after sign-in. Sign-out: the customer's basket stays saved; the browser starts a new, empty guest basket |
| F-31 | Delivery area | `PUT /basket/zone` `{"zone": "<slug>"}` (active zones from `GET /delivery-zones`) or `{"zone": null}`. Then `delivery` = `{fee_kes, standard_fee_kes, free_delivery_threshold_kes, amount_to_free_delivery_kes, is_free}` and `total_kes` = subtotal + fee. **No zone: `zone`, `delivery` and `total_kes` are `null`** (no fee is invented). A zone that the shop later deactivates is **ignored with a warning**: basket warning `zone_unavailable`, `zone` and `delivery` are `null`, no fee is charged, until another is chosen. (The basket keeps the old choice in the database; if the shop re-activates that area, it applies again. Architect decision, Stage A, 2026-12-07.) Replaces the browser-only area choice after sync (F-6 in the plan) |
| F-32 | Price changes | `POST /basket/review` clears `price_changed` warnings once the customer has seen them. **Only the review step clears them**: adding more or changing a quantity keeps the warning (corrected 2026-12-05, see below) |
| F-33 | Errors and limits | `basket` limit: 60 writes/min per customer, or per IP for guests (429 `rate_limited`, `Retry-After`). Reads count against the general limits (120/min signed out, 240/min signed in). All basket responses are `Cache-Control: private, no-store` |

**Example (`GET /api/v1/basket`, signed-in customer with a zone):**

```json
{
  "lines": [
    {
      "id": "3f2c…", "kind": "product",
      "product": {"slug": "sukuma-wiki", "name_en": "Sukuma wiki bunch", "name_sw": "Sukuma wiki",
                  "unit_label": "bunch", "image": null, "tile_tone": "green", "is_demo": true},
      "meal_kit": null, "quantity": 3, "unit_price_kes": 30, "counted_quantity": 3,
      "line_total_kes": 90, "kit_saving_kes": 0, "is_available": true, "warnings": []
    }
  ],
  "item_count": 3, "subtotal_kes": 90, "kit_savings_kes": 0,
  "zone": {"slug": "kilimani", "name": "Kilimani"},
  "delivery": {"fee_kes": 150, "standard_fee_kes": 150, "free_delivery_threshold_kes": 1500,
               "amount_to_free_delivery_kes": 1410, "is_free": false},
  "total_kes": 240, "warnings": [], "updated_at": "2026-12-05T20:29:20+03:00"
}
```


## Frontend response (2026-12-06, Phase 5 frontend)

Built against contract **v0.3.2** on `feature/phase-5-frontend` (which includes `feature/phase-5-backend`). No contract change made by the frontend.

**Followed as written:** S-0 sign-in flow (allauth headless browser client: `code/request` with `X-Turnstile-Token`, `code/confirm`, session `GET`/`DELETE`; 401 = signed out or code sent, 409 = code expired); F-21 to F-33. Every basket write replaces the query data with the response (F-22); nothing is computed in the browser (F-29); price warnings are cleared only by `POST /basket/review` (F-32, corrected); the basket is read after sign-in (F-30) and the `basket_merged` warning, including `items_not_merged`, is shown once and kept for that tab until dismissed. A zone the basket refuses (422) is not sent again in that tab, and the browser falls back to the basket's zone. `available_quantity` of 0 on an available line is handled (shown as "none left right now").

**KI-028:** the frontend reads the basket after sign-in; it does **not** hold basket writes made in other tabs while the code is being confirmed (accepted as rare for Phase 5).

**KI-031 (exact stock via `max_quantity` / `available_quantity`):** the frontend shows these numbers only as "Only N left" and to block "+". Capping them at the low-stock number on the backend would need no frontend change.

### Frontend requests to the backend (proposals, not changes)

| # | Request | Why |
|---|---|---|
| FB-6 | A simulated SMS backend that is allowed under **production settings** in CI only (e.g. writes codes to a file inside the CI job), so Real-stack CI can sign in through Next.js against production-settings Django | Review ARC-3 (High): sign-in is tested against real Django only with development settings (opt-in `E2E_SMS_LOG`); production settings refuse the development SMS backend |
| FB-7 | Avoid one database-backed rate-limit hit on every page view: the header's basket count reads `GET /basket` per page, and each read counts against the anonymous limit in PostgreSQL. Options: exempt `GET /basket` for visitors without a basket, or send a small "has basket" hint (e.g. a non-HttpOnly cookie with no data) so the browser skips the read | Review ARC-8; with KI-014/KI-027 the per-IP counting through the rewrite is also not yet right |
| FB-8 | Item **names** (not only slugs) in `items_not_merged` | The merge notice must show names; today the frontend turns each slug into words ("sukuma-wiki" → "sukuma wiki"), which is readable but not the shop's real name |

## Phase 6: contract v0.4.0 (backend, 2026-12-17), now v0.4.1

**Status: AGREED 2026-12-17; v0.4.1 2026-12-22** (D-099): every endpoint is built and the 501 entries are removed (see the change log). Any change now needs a version bump, a row in the change log above and both sides' agreement.

All checkout endpoints need a signed-in customer (401 `not_authenticated`) and `X-CSRFToken` on writes (403 `csrf_failed`). Money is whole KES. Times are ISO 8601 with the `+03:00` offset (Africa/Nairobi).

### Endpoints

| # | Method and path | Success | Errors (all RFC 9457 with `code`) |
|---|---|---|---|
| C-1 | `GET /addresses` | 200 `Address[]` (newest first, at most 20, not paginated) | 401; 429 |
| C-2 | `POST /addresses` (`AddressWrite`, `pin_confirmed: true`) | 201 `Address` | 422 `validation_error` / `address_outside_zone` (+`pin_county`); 409 `zone_unavailable` / `address_limit` (20); 429 `rate_limited` (20 address saves, changes or deletions per hour per customer); 503 `geo_unavailable` |
| C-3 | `PATCH /addresses/{address_id}` (any subset; moving the pin or zone needs `pin_confirmed: true` and is checked again) | 200 `Address` | as C-2 (including 429), plus 404 for an id that is not the customer's |
| C-4 | `DELETE /addresses/{address_id}` | 204 | 404; 429 (shares C-2's limit) |
| C-5 | `POST /delivery/quote` `{"address": id}` | 200 `DeliveryQuote` | 422 (unknown or other customer's address → field `address`) → 400 `basket_empty` → 422 `address_outside_zone` (+`pin_county`; the saved pin no longer fits its zone, the same check as placement, CD-10) → 409 `zone_unavailable`; 429 `rate_limited` (60 quotes per hour per customer) |
| C-6 | `GET /delivery/slots?zone=slug` | 200 `DeliverySlot[]` (next 7 days, time order; fast zone → `[]`) | 422 (zone missing / not active) |
| C-7 | `POST /orders` + header `Idempotency-Key` | **201** `Order` (placed) / **200** `Order` (identical retry) | 400 `basket_empty` / `idempotency_key_invalid`; 409 (below, including `too_many_open_orders`); 422 `validation_error` / `address_outside_zone` / `idempotency_key_reused`; 429 `rate_limited` (10 order placements per hour per customer) |
| C-8 | `GET /orders?page=&page_size=` | 200 `PaginatedOrderSummaryList`, newest first | 422 (page not a whole number ≥ 1, page_size not 1–100); 404 (page past the end), as the catalogue lists |
| C-9 | `GET /orders/{reference}` | 200 `Order` with `history` | 404 for any reference that is not the customer's; the reference is read case-insensitively, surrounding spaces ignored |
| C-10 | `GET /store-settings` | adds `payment_hold_minutes` (10–120, default 30) | — |

### Addresses and the pin (A-4)

- The **zone decides** mode (fast / slots) and fee. The **pin is checked** on the server when saved: inside Kenya and one of our counties; its county (temporary Google Geocoding check) equals the zone's county; for a fast zone, within `fast_radius_km` of the dispatch point (straight line, no API call).
- A failed check is **422 `address_outside_zone`** with `pin_county` (our county code for the pin, or `null` outside our counties) so the zone list can be narrowed. The client never sends a county or a fee; the stored `county` is **our zone's**, not Google's answer.
- Google errors while saving are **503 `geo_unavailable`** (nothing saved). Other customers' address ids are 404 (C-3/C-4) or a field error (C-5/C-7), never a hint that the id exists.
- Orders keep their own address copy; editing or deleting a saved address never changes a placed order.

### Delivery quote and slots

- `DeliveryQuote`: `zone`, `mode`, `basket_subtotal_kes` (current prices × the **requested** quantities: the same rule as placing the order), `has_stock_problems` (true when any line cannot be supplied in full now: placing would give 409 `out_of_stock`, so send the customer to the basket first), `base_fee_kes`, `free_delivery_threshold_kes` (zone's, else the store's; null = none), `delivery_fee_kes` (0 at or above the threshold), `total_kes` = subtotal + fee (**send this as `expected_total_kes`**), `eta_min_minutes`/`eta_max_minutes` (fast zones: the zone's own estimate, raised to the Google Routes drive time when that is longer; never an error), `slots` (slot zones, next 7 days).
- Before answering, the quote returns overdue unpaid holds (D-098), so `has_stock_problems` and slot availability are current. The saved pin is re-checked against its zone exactly as at placement (CD-10): **422 `address_outside_zone`** if it no longer fits.
- A slot shows only `is_available` (false when full or past `cutoff_at`); **remaining capacity is never exposed**. Capacity is checked again under the slot lock at placement.

### Placing an order (C-7)

**Body:** `address` (the customer's), `payment_timing` (`pay_now` / `pay_on_delivery`, must be allowed by store settings now), `slot` (required for a slot zone and of that zone; `null` for a fast zone), `expected_total_kes`.

**Idempotency-Key** (required header; any UUID; stored per customer, unique per customer):

| Case | Answer |
|---|---|
| First success | **201** + `Order`; stock reserved, basket emptied |
| Same key, same request | **200** + the original `Order`; nothing reserved again, even if the basket changed since |
| Same key, different request, after that key **placed an order** | **422 `idempotency_key_reused`** |
| Header missing or not a UUID | **400 `idempotency_key_invalid`** |
| A refused request (any 4xx) | Records nothing: the same key may be sent again (identical or not) and is checked afresh |
| Two identical requests in parallel | The customer's basket row is locked first, so the second waits and then gets the 200 replay (never 409 or `basket_empty`) |

- **"Same request"** = same canonical hash: SHA-256 of the UTF-8 JSON object `{"address", "expected_total_kes", "payment_timing", "slot"}` with keys sorted, no spaces, UUIDs as lower-case hyphenated strings, `expected_total_kes` as a plain JSON integer, `slot` `null` when absent. Fields not in the contract are ignored and not hashed. Header case and UUID letter case do not matter. The basket's contents are **not** in the hash: a replay returns the original order even if the basket changed since (expected, see the client rule).
- **Client rule:** make a **new key each time the customer presses Place order**, and reuse it only while the outcome is unknown (timeout, network error): for automatic retries, and for the next press of the unchanged request. 401, 403 and 429 are answered before the key is looked up, so after an unanswered send they leave the outcome unknown. Accepting new totals or changing the address, slot or payment option is a new press, so a new key. (The server cannot enforce this after a 409, because refused requests record nothing; it enforces 422 only for a key that already placed an order.)

**Recalculation (server-authoritative):** prices, quantities, kit parts, fee and slot are worked out again from current data, with stock read **from locked stock rows only**. Client totals are never trusted.

- `subtotal_kes` = Σ (current unit price × **requested** quantity) over the basket's lines (a kit line uses the kit's own price); `kit_savings_kes` = Σ kit saving × quantity (information only, already inside the kit price); `delivery_fee_kes` = 0 if `subtotal_kes` ≥ the effective free-delivery threshold, else the zone fee; `total_kes` = `subtotal_kes` + `delivery_fee_kes`.
- `expected_total_kes` must equal `total_kes` **exactly**; any difference (higher or lower) is `price_changed`.
- **A line is never shrunk.** If any line's requested quantity cannot be supplied (sold out, not on sale, or stock used by earlier lines; kits count their parts), the whole order is refused.

**All checks, in order (the first that fails answers):** 401 sign-in → 403 CSRF → 429 rate → 400 `idempotency_key_invalid` → 422 body shape → (customer's basket row locked) existing key: 200 replay / 422 `idempotency_key_reused` → 400 `basket_empty` → 422 `validation_error` on `address` / `slot` (not the customer's, slot missing or not allowed, slot of another zone) → 422 `address_outside_zone` → the 409s below. So a retry after success gets the 200 replay although the basket is now empty.

**409 answers (one per request, in this order of precedence):**

1. `too_many_open_orders` (v0.4.1, D-099): the customer already has `max_open_orders` open orders (store setting, default 5). **Open** = `awaiting_payment` and not yet overdue, `confirmed`, `preparing`, `out_for_delivery`. Counted while the customer's basket row is locked, so parallel placements cannot both slip under the cap. Adds `limit` and `open_orders`.
2. `zone_unavailable`: the address's zone is not active now.
3. `payment_timing_unavailable`: the chosen payment option is switched off in store settings.
4. `out_of_stock`: with `lines` (`OutOfStockLine`: `line_id`, `kind`, `slug`, names, `requested_quantity`, `available_quantity`, exact only where the catalogue shows exact stock, D-079, else `null`; a line no longer on sale gets an exact `0`).
5. `slot_unavailable` (past its cut-off or switched off; checked first) / `slot_full` (no place left).
6. `price_changed`.

Every 409 carries **`totals`** (`OrderTotals`) recalculated at that moment with the rule above; on `zone_unavailable` (and on `too_many_open_orders` when the zone is not active), `delivery_fee_kes` and `total_kes` are `null`. Nothing is reserved and the basket is unchanged on any error.

**422 `address_outside_zone`** at placement: the saved pin no longer fits its zone (the zone's county or the fast radius changed since). No Google call is made while placing an order.

**Holds (A-1, D-093):** pay now → `awaiting_payment`, stock held until `reserved_until` = placement + `payment_hold_minutes`; unpaid by then → `expired` (stock returned). Pay on delivery → `confirmed`, held until delivered or cancelled. Payment itself is Phase 7.

### Order reads

- **Reference (A-7):** `SF-` + 8 characters of Crockford base32 (no I, L, O, U), e.g. `SF-7K3M9QX2`; random, unguessable; the only id in customer URLs; unique (database constraint: a generated reference that collides is regenerated). Lookups ignore letter case and surrounding spaces. Any reference that is not the customer's (including a real one) is 404.
- **Statuses:** `awaiting_payment`, `confirmed`, `preparing`, `out_for_delivery`, `delivered`, `cancelled`, `expired` (Phase 7 adds payment states). `history` lists `{status, changed_at}` oldest first; staff notes, actors and reasons are never shown to customers.
- `lines` are snapshots taken at placement (name, unit price, quantity, line total; a kit line lists its `parts`); later catalogue changes never alter an order.
- `delivery.slot` (`OrderSlot`: date, start, end) is the booked slot as placed, without an availability flag; `delivery.eta_*` is the fast zone's own estimate copied at placement (no Google call while placing), null for slot zones.
- `reserved_until`: pay-now orders only (null for pay on delivery); kept after the order moves on. Show a countdown only while `status` is `awaiting_payment`.
- `totals` (`OrderTotals`) are never null on an order; the nullable variant appears only as `ProblemDetail.totals` on 409s.
- **Line order** ("earlier lines" for stock): the basket's order, oldest line first (`created_at`, then id), as in `GET /basket`.

### Points for the Architect (proposals in this draft, not in the plan's wording)

| # | Point | Proposal |
|---|---|---|
| CD-1 | Precedence of the two 409s the plan does not order | `zone_unavailable`, then `payment_timing_unavailable`, before the plan's `out_of_stock` → `slot_*` → `price_changed` (both make the order impossible whatever the basket) |
| CD-2 | `payment_timing_unavailable` and `slot_unavailable` | New codes: an option switched off by staff, and a slot past its cut-off, are different from "full" |
| CD-3 | Reference length | 8 characters (≈ 40 bits) instead of the plan's 6-character example (≈ 30 bits), for more margin |
| CD-4 | `GET /delivery/slots` needs sign-in | Checkout requires sign-in; avoids publishing booking patterns |
| CD-5 | At most 20 saved addresses (409 `address_limit`) | Bounds storage and abuse |
| CD-6 | Quote is `POST` (body: address id) | Keeps the address id out of URLs and logs; it reserves nothing |
| CD-7 | Draft endpoints answer 501 | Plan §6 ("stubs may return 501"). **Fulfilled; removed in v0.4.1** |
| CD-8 | Fresh totals and the quote subtotal use **requested** quantities | Same figures a successful order would charge; the quote's `has_stock_problems` and `out_of_stock.lines` say what cannot be supplied |
| CD-9 | Quote refuses an empty basket (400 `basket_empty`) | Nothing to deliver |
| CD-10 | Quote re-checks the saved pin like placement (KI-040) | **Accepted in v0.4.1** (D-099): 422 `address_outside_zone`, so a quote never promises what placement refuses |

**Notes for v0.3.3 consumers:** no path removed or renamed. `ProblemDetail.code` gains values (exhaustive switches or maps must add them; `errors.ts` done). `store-settings.payment_hold_minutes` is new and **required**: old mocks and fixtures need it (done in this commit). `GET /basket` line order changes after a merge (RB-1). `out_of_stock.available_quantity` is often `null` (D-079): send the customer back to the basket rather than suggesting a number.

**For the Frontend:** the generated types and `src/api/errors.ts` already include the new codes, with placeholder wording added by the backend so the build compiles; please review the wording (WS-4). `store-settings.payment_hold_minutes` is new and required; fixtures were updated.

## Phase 7: contract v0.5.0 (backend K1, 2026-12-25)

**Status: AGREED at `e9a79a0` (Coordinator, 2026-12-30, D-105).** Gate round 1 on `166041e` (2026-12-25): **changes requested**; PD-1 to PD-10 accepted; no new field for late-code limits (F1 handles the 409). This version takes in the requested changes (every 409 refusal listed for staff; `payment_pending` rule; instructions null without a Pochi number or after `reserved_until`; attempts kept after the order ends; reopened and moved code rows; refund destination and payer's number pending OW-1). Written from `docs/PHASE_7_PLAN.md` §3 (approved, D-103) for the Coordinator's contract gate (plan §9), after two independent reviews (security, architecture; see "Review" below). The payment endpoint answers **501 `not_implemented`** until Phase 7 B1 builds it, as in Phase 6. Nothing here marks a payment paid: only staff do that, in Django admin (ADR-0012).

### Endpoint

| # | Method and path | Success | Errors (all RFC 9457 with `code`) |
|---|---|---|---|
| P-1 | `POST /orders/{reference}/payments` + header `Idempotency-Key`, body `{"mpesa_code": "TEST1234AB"}` | **201** `Order` (code recorded) / **200** `Order` (identical retry), the order **as it is now** | 400 `idempotency_key_invalid`; 401; 403 `csrf_failed`; 404 (not the customer's order); 409 (below); 422 `validation_error` (field `mpesa_code`) / `idempotency_key_reused`; 429 `rate_limited` (10 codes per hour per customer, `DJANGO_THROTTLE_PAYMENT_SUBMIT`); **501 until B1** |

**The code:** all whitespace is removed and the letters a–z made capital (`test 1234ab` → `TEST1234AB`); then it must be exactly **10 letters and digits** (the M-Pesa confirmation code format). A code is unique **for good** across all payments, rejected ones included (plan §5). The body has only the code: the payer's number is never sent; staff read it from the statement.

**Outcomes (plan §3.3, every row):**

| Situation | Answer | Order | Code (payment) | Stock |
|---|---|---|---|---|
| Code sent, order `awaiting_payment`, hold not overdue (pay now) | 201 | `awaiting_verification`: the hold stops expiring; no automatic end (P7-4) | `awaiting_verification` | stays held |
| Staff find it, exact amount | — | `confirmed` | `paid` | stays held |
| Staff cannot find it, 1st or 2nd code | — | `awaiting_payment`, `reserved_until` = rejection + `payment_hold_minutes` (P7-3) | `rejected` | stays held |
| Staff cannot find it, **3rd** code | — | `cancelled` by that same staff action | `rejected` | released |
| Staff find it, wrong amount | — | `cancelled` (staff) | `refund_due` | released |
| Code sent after the hold ran out: an overdue hold is expired first (D-098), so this is the next row | 201 | `expired` | `late` | already released |
| Code sent to an `expired` or `cancelled` order ("Already paid? Send your code") | 201 | unchanged: never revived (D-093) | `late`, then `refund_due` if found, else `rejected` | already released |
| Order cancelled while its code is being checked | — | `cancelled` | stays `awaiting_verification`, then `refund_due` if found, else `rejected` | released |
| Cancelled after paid | — | `cancelled` | `refund_due` | released |
| **Reopened** (staff; a code rejected too early) while the order is `awaiting_payment` | — | `awaiting_verification` (the hold stops expiring) | back to `awaiting_verification`; its attempt is given back (`payment_attempts_left` + 1) | stays held |
| Reopened while the order already has a code `awaiting_verification` | — | unchanged | **refused** (v0.5.1 wording: one code waits at a time, so staff check the waiting one first) | unchanged |
| Reopened while the order is already `paid` | — | unchanged | back to `awaiting_verification`; if found: `refund_due` (paid twice) | unchanged |
| Reopened while the order is `expired` or `cancelled` (the 3rd rejection included) | — | unchanged: **never revived** | becomes `late`, then `refund_due` if found, else `rejected`; attempts unchanged | already released |
| **Moved** (superuser; a code typed on the wrong order A) out of A: allowed only while the code is `awaiting_verification`, `late` or `rejected`, and only to another order of **the same customer** that has no code waiting, late or found (v0.5.1 wording) | — | A `awaiting_verification` because of it → `awaiting_payment` with a new `payment_hold_minutes`; any other A: unchanged | leaves A's `payments`; A's attempts unchanged (it was not a rejection, or the rejection is given back) | A: stays held / unchanged |
| Moved into order B (a pay-now order of any customer; refused if B has a code `awaiting_verification` or a code found) | — | B `awaiting_payment` → `awaiting_verification`; B `expired` or `cancelled` → unchanged, **never revived** | in B as `awaiting_verification`, or `late` on an ended B | B: stays held / already released |
| Refund sent by the owner and recorded (superuser) | — | unchanged | `refunded` | — |
| Pay on delivery: rider records the code at the door (contract v0.6.0) | — | `delivered` | `awaiting_verification`, then `paid` or `rejected` (staff list "delivered but unpaid") | sold |

**Refunds** are sent by the owner by phone; the system never moves money and the API never shows a refund amount or number (P7-5). **Where a refund goes, and how staff learn the payer's number, are pending the owner (OW-1):** Pochi la Biashara may hide the payer's full number on the statement, so the contract does not assume staff can see it. Money found for a refused or late code is refunded.

**409 answers (one per request, in this order):**
1. `payment_not_expected`: a pay-on-delivery order takes no code here (in any status).
2. `order_already_paid`: a code on this order was already found (`paid`, `refund_due` or `refunded`).
3. `payment_pending`: a code for this order is still `awaiting_verification`. On an `expired` or `cancelled` order only a `late` code still being checked counts.
4. `payment_attempts_exhausted`: on an `expired` or `cancelled` order, 3 late codes were already sent. (A pay-now order that is `awaiting_payment` always has codes left, because the 3rd rejection cancels it.)
5. `mpesa_code_used`: the code is already on a payment; **never says whose order**.

On an `expired` or `cancelled` order `payment_pending` and `payment_attempts_exhausted` count late codes only; otherwise the code is recorded as `late` (201). **Every 409 refusal is listed for staff** (customer, order, code, reason), once per customer, order and code, so money that was really sent is found and refunded.

**Idempotency-Key:** required UUID, unique per customer among payment codes (a separate set from `POST /orders` keys). Same key, same order and same cleaned code → **200** with that order as it is now; same key with a different order or code, after that key recorded a payment → 422 `idempotency_key_reused`. A refused request creates no payment and changes no order; a 409 refusal is listed for staff as above. **Check order:** 401 → 403 → 429 → 400 key → 422 body → 404 → (order row locked; an overdue hold is expired first) existing key: 200 / 422 reused → the 409s.

### New fields

- **`Order.status`** gains `awaiting_verification` (also in `history`). Exhaustive status maps must add it. `confirmed` now also follows a paid pay-now order.
- **`Order.payments`** (`OrderPayment[]`, newest first, `[]` when none): every code sent for the order: `mpesa_code` (as stored), `status` (`PaymentStatusEnum`: `awaiting_verification`, `paid`, `rejected`, `late`, `refund_due`, `refunded`), `submitted_at`, `decided_at` (the last staff decision; null while `awaiting_verification` or `late`). Staff-only details (who checked, the amount received, the payer's number, refund records, reasons) are never in the API.
- **`Order.payment_status`** and **`OrderSummary.payment_status`** (null when no code): the order-level status, **the first of** `refund_due`, `paid`, `awaiting_verification`, `late`, `refunded`, `rejected` that any of its codes has, so a refund due is never hidden behind a later code.
- **`Order.payment_attempts_left`**: pay now only (null for pay on delivery); 3 minus the codes staff rejected; a reopened code gives its one back; late codes do not use one. **It keeps its value after the order ends:** 0 on a `cancelled` order means the third rejection cancelled it. New codes are accepted only while `awaiting_payment` (or as late codes).
- **`Order.payment_instructions`** (`PaymentInstructions`, else null): only while a pay-now order is `awaiting_payment`, **before `reserved_until`**, and **a Pochi number is set**; otherwise null, never a placeholder or dialable demo number: `method` (`PaymentMethodEnum`: `pochi_la_biashara`), `pochi_number`, `pochi_name` (max 60). Read live from the store's setting, which only the superuser can change (audited, plan §5). Pay exactly `totals.total_kes`; keep the order reference with the M-Pesa message. Both values are the owner's personal data: keep them out of logs and analytics.
- **`Order.reserved_until`**: a rejected code moves it to rejection + `payment_hold_minutes`; countdown only while `awaiting_payment`, as before.
- **O-14:** `basket_merged.items_not_merged[]` gains **`quantity`** (required): how many the guest basket had that were not moved ("3 × Tomatoes"). Sent from this version; a notice saved in a session before it counts each item as one.
- **C-7 open orders (rule of this version, built in B1):** `too_many_open_orders` also counts `awaiting_verification` orders (plan §1 item 3). Delivery slots already count them.

**Before B1 merges**, the server sends `payments: []`, `payment_status: null`, `payment_instructions: null` and `payment_attempts_left` 3 (pay now) / null (pay on delivery): true, because no payment records exist yet and Pay now is switched off (P7-2).

### For the pay screen (F1)

- **Never say "you haven't been charged" on a pay-now order** (plan §1 item 2): the customer may have paid and not sent the code. On an `expired` or `cancelled` pay-now order, offer "Already paid? Send your code" (recorded as `late`); `payment_instructions` is null there.
- **Staff decisions are not pushed.** Refresh with `GET /orders/{reference}` (for example every 30 s while the page is open and the order is `awaiting_verification`). There is no automatic end while staff check.
- **Countdown:** `reserved_until`, only while `awaiting_payment`; after a rejection it restarts with `payment_hold_minutes`.
- **Refund due:** say the money will be sent back; no amount and no number (where it goes is pending OW-1).
- **`mpesa_code_used`** after a code staff rejected by mistake: suggest contacting the shop (staff can reopen it).
- Add "M-Pesa charges may apply" without a figure (plan §5).

### Points for the Coordinator (choices made in this draft, within the plan)

| # | Point | Proposal |
|---|---|---|
| PD-1 | Who sends a pay-on-delivery code | The rider at the door (plan §3.2), contract v0.6.0. P-1 answers 409 `payment_not_expected`; B1's payment service has the pay-on-delivery rule ready for the rider API |
| PD-2 | Where the Pochi number appears | Only in a pay-now order's `payment_instructions`, never in public `GET /store-settings` |
| PD-3 | A late code | **201** with payment `late` (recorded, as D-093 requires), not an error |
| PD-4 | Answer body | The `Order` as it is now (one shape for the pay screen) |
| PD-5 | Limits | 10 codes per hour per customer (429); 3 rejected codes per pay-now order; 3 late codes per expired or cancelled order, one checked at a time ("a cap on tries", plan §5) |
| PD-6 | Rejection reasons | Not shown to customers; staff notes stay in admin |
| PD-7 | O-14 built in K1 | One known value at merge time; the server never breaks the published shape (as v0.4.0's `payment_hold_minutes`) |
| PD-8 | Frontend files in this PR | Only what CI needs with the regenerated types: `schema.d.ts` (generated); one short shared placeholder for the five new codes in `errors.ts` (`/basket` is 169.9 kB of 170); a placeholder `awaiting_verification` label in `checkout-format.ts`; the new fields in two mock fixtures; the mirrored merge test. WS-4 replaces the wording in F1 |
| PD-9 | The 3rd rejection | Cancels the order in the same staff action (plan §3.3 "staff cancel"), rather than leaving an unpayable order to expire |
| PD-10 | `payments[]` and an order-level `payment_status` | Instead of "latest code only", which could hide a refund due (late codes, reopened or moved codes) and would not fit rider codes in v0.6.0 |
| PD-11 | Payer's number | Never in the API (it is deleted with the account, plan §8). **How staff get it is pending OW-1**: Pochi may hide the payer's full number, so it is not assumed to come from the statement |

### Owner question (decided 2026-12-30, D-107)

| # | Question | Why | Recommendation |
|---|---|---|---|
| OW-1 | How staff check a Pochi payment (already open in plan §11.4) and **whether the sender must match** | Security review SEC-001 (High): "found on the statement with the exact amount" alone lets a payment made to the same Pochi number for something else (an in-person sale) be claimed online, or someone else's code be claimed on an expired order and refunded. The code itself is the statement's unique transaction id, so one statement line can only ever be used once online | Staff confirm the **sender's name, or the part of the number the statement shows**, matches the customer (or ask the customer) before `paid`; decide **where refunds go** (the contract no longer assumes the payer's full number is visible: Pochi may hide it); and a Pochi number used **only for online orders**. B1 builds the queue and marks this evidence step and the refund destination pending until you decide |

**Decided (D-107, 2026-12-30):** staff match the M-Pesa code, the exact amount and the **sender's name**; if the name differs they contact the customer first. The Pochi number is used **only for online orders**. **Before a refund** the owner confirms the payer's number with the customer and checks that its M-Pesa name matches the payment. This is staff procedure: the API is unchanged (it never shows a refund number or amount), and the generated contract keeps the text agreed at `e9a79a0`. B1 writes it into the staff guide.

### Review (2026-12-25, read-only, agents that did not write it)

- **Security (`code-modernization:security-auditor`)**: 0 Critical, 1 High (SEC-001 → OW-1 above; the refund destination is part of OW-1), 2 Medium (SEC-002 unlimited late codes → late-code cap; SEC-003 indefinite holds → open-order rule made part of this version, one code checked at a time, P7-4 alert in B1), 4 Low (key scope, staff-list entry once per customer and code, `pochi_name` length and personal data, instructions read live from the superuser-only setting): all taken into the text.
- **Architecture (`code-modernization:architecture-critic`)**: H-1 third rejection (PD-9), H-2 latest-only payment (PD-10), H-3 overdue hold (expired first, a row added); M-1/M-2 late outcomes and "cancelled while checked" rows; M-3 `amount_kes` removed from the code and instructions (the order has `totals.total_kes`); M-4 key scope; M-5 `PaymentMethodEnum` named; M-6 F1 notes above; M-7 payer's number (PD-11); Low items (`decided_at`, `confirmed` label, 409 text in the generated file): all taken in. Kept as B1 notes: whether replays count toward the 10-per-hour limit, whitespace cleaning tests, recording which Pochi number was shown on each payment, moved-code tests; B5: create a sandbox payment record only once a receipt code exists, so `mpesa_code` stays required.

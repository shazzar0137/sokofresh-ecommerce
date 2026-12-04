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

## What the contract contains today (Phase 4)

- `GET /api/v1/health` (Phase 3).
- Public catalogue and store (Phase 4, read-only, no sign-in): `GET /api/v1/categories`, `/products`, `/products/{slug}`, `/meal-kits`, `/meal-kits/{slug}`, `/store-settings`, `/delivery-zones`. Details: `backend/documentation/api/API.md`.
- `ProblemDetail` and `FieldError` schemas: every operation documents `4XX` and `5XX` responses as `application/problem+json`.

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

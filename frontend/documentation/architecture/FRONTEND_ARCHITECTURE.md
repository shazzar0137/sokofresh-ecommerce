# Frontend Architecture (as implemented)

_Updated 2026-12-07 (Phase 5 sign-in and basket; Phase 4 catalogue storefront before). Describes the code that exists. Plans and requirements are in `FRONTEND_ANALYSIS_2026-11.md`; decisions in ADR-0001, 0004, 0009, 0011, 0013._

## 1. How a page reaches the customer

```mermaid
flowchart LR
  B[Browser] -->|"GET /, /shop …"| N[Next.js server]
  B -->|"/api/v1/* , /_allauth/* (same origin)"| N
  N -->|rewrite| D[Django backend]
  N -->|static HTML + JS| B
```

- Pages are **Server Components**. With `cacheComponents`, every route is **partially prerendered**: the static shell (layout, headings, hero text) is built at `next build`; catalogue sections stream in per request inside `<Suspense>`, each with its own loading, empty and error state. The build never calls Django (`connection()` in `load.ts`; verified by building against a closed port). Only interactive pieces are Client Components (search box, area picker, Add buttons, notice).
- **Server-side catalogue reads (Phase 4).** Public catalogue data is fetched on the server, straight from `BACKEND_ORIGIN` (no cookies), through `src/features/catalogue/server/catalogue-api.ts`: one `"use cache"` function per endpoint, shared by all visitors for 30 s (`cacheLife` stale/revalidate 30, expire 300, contract F-9). A failure is returned as a plain value (a thrown error loses its status crossing the cache boundary) and cached for about 1 s only. `load()` turns it into an `ApiError` for the section. Accepted trade-off (review ARC-1): during an outage longer than 30 s, sections show an error rather than older data; prices and stock should not be shown stale.
- **Browser-side calls** (search suggestions) use the same-origin rewrite and TanStack Query.
- **Same-origin API (ADR-0011 item 3).** The browser calls `/api/v1/...` and `/_allauth/...` on the storefront's own address; `next.config.ts` rewrites them to `BACKEND_ORIGIN`. Cookies (HttpOnly session, readable `csrftoken`) stay first-party, so no CORS is needed. Verified: path, query, method, cookies and `X-CSRFToken` reach Django; Django's `Set-Cookie` comes back.
- What Django receives through the rewrite: `Host` = the backend's own host, `Origin` = the browser's origin, `X-Forwarded-Host` = the storefront host. Consequence for the backend (coordination note in `shared/documentation/CONTRACTS.md`): production `ALLOWED_HOSTS` must contain the backend's internal host name and `CSRF_TRUSTED_ORIGINS` the storefront origin.

## 2. Configuration

| Setting | Where | Notes |
|---|---|---|
| `BACKEND_ORIGIN` | server only | Validated origin (scheme + host + port). **Required** for `next build` and `next start` because rewrites are baked into the build; defaults to `http://127.0.0.1:8000` for `next dev` and `next typegen`. `src/config/backend-origin.ts` |
| `NEXT_PUBLIC_SITE_URL` | public | Metadata base; an `https://` value turns on HSTS and `upgrade-insecure-requests` |
| `NEXT_PUBLIC_API_MOCKING` | public | `enabled` starts MSW in `next dev` only; production builds remove the code |
| `NEXT_PUBLIC_SHOW_DESIGN_SYSTEM` | public | `true` exposes `/design-system` in a production build (used only by the e2e build) |
| `MEDIA_ORIGINS` | server only | Comma-separated `https://` origins product and kit images may come from (object storage, KI-023). Becomes `images.remotePatterns`; images from anywhere else are dropped by the mapper (F-14). In development the local backend is added automatically (and `dangerouslyAllowLocalIP` is on, development only). `localPatterns: []`: no local image optimisation (review SEC-2). `src/config/media-origins.ts` |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | public | Cloudflare Turnstile **site** key for sign-in (public by design; the secret key is the backend's). Development and tests fall back to Cloudflare's always-pass test key; a production build without it shows "sign-in unavailable". `src/config/public-env.ts` |

Next.js 16 options kept from `create-next-app`: `cacheComponents`, `partialPrefetching`, Tailwind through `@tailwindcss/turbopack`. Also `poweredByHeader: false`, `reactStrictMode`, `images.qualities: [75]` (required in Next 16), AVIF/WebP. Redirect `/search` → `/shop` (keeps the query). `cacheHandlers.default` points at the stale-while-revalidate wrapper (P5-F4). A `/sign-in` header rule adds Turnstile to the CSP for that page only (P5-F1). `turbopack.resolveAlias` maps `msw/browser` to a stub for the server build (MSW's browser module has no Node build, which broke `npm run dev`; the `default` condition works but is not in the documented list, review ARC-10).

## 3. API layer (`src/api/`)

| File | Role |
|---|---|
| `schema.d.ts` | Generated from `shared/contracts/openapi.yaml` by openapi-typescript (`npm run api:types`). Never edited by hand; CI fails if stale (`npm run api:check`) |
| `client.ts` | openapi-fetch client typed by `paths`; 15 s timeout; network/timeout errors become `ApiError`; CSRF middleware; `unwrap()` turns results into data or a thrown `ApiError` |
| `errors.ts` | RFC 9457 problem details: runtime shape check, `ApiError` (`status`, `code`, field errors, `Retry-After`), friendly message per code. The message table is typed `Record<ApiErrorCode, string>`, so a new backend code is a compile error until it has wording |
| `csrf.ts` | Reads `csrftoken`, sends `X-CSRFToken` on POST/PUT/PATCH/DELETE, bootstraps the cookie from `/_allauth/browser/v1/config` once if missing (contract F-6) |
| `query-client.ts` | TanStack Query defaults: 30 s stale time; retries only network/timeout/502/503/504, at most twice; mutations never retried |
| `server-client.ts` | `server-only` client that calls Django directly for public data (no cookies forwarded) |
| `queries/health.ts` | `queryOptions` for `GET /api/v1/health` |

Catalogue feature (`src/features/catalogue/`):

| File | Role |
|---|---|
| `server/catalogue-api.ts` | Cached server reads: products, categories, meal kits, delivery zones, store settings (generated query types) |
| `server/load.ts` | Request-time wrapper: `connection()`, failure → `ApiError`, log line with status and code only |
| `mappers.ts` | API → view models. Never computes prices or stock; drops what would mislead (invalid price → item not listed; old price not higher → not shown; unclear kit contents → kit not addable; unknown zone mode → zone dropped). Image URLs checked against `MEDIA_ORIGINS` |
| `shop-params.ts` | `/shop` address = state (`q`, `category`, `ordering`, `page`), validated to the API's rules (F-16, F-17); `shopHref()` builds links |
| `shop-results.tsx`, `meal-kit-results.tsx` | Server Components for the results, states and pagination |
| `shop-title.ts` | Page title naming the search or category (announced on navigation, A11Y-1) |
| `home-queries.ts`, `store-messages.ts`, `tile-tones.ts` | Home page queries; top-bar messages from settings; the 15 design tile colours |

Delivery (`src/features/delivery/`): area picker (button + lazily loaded Radix dialog), `localStorage` store holding only the zone slug, wording helpers (fast zones show the API's range, slot zones never show minutes, A-12). Authentication (`src/features/authentication/`, Phase 5): allauth headless client (`allauth.ts`), sign-in form with Turnstile, `useSession`, Account menu, safe return path. Cart (`src/features/cart/`, Phase 5): server basket through TanStack Query (one key `["basket"]`), basket actions, header button with drawer, `/basket` page, message area, merge notice. See §9.

The frontend formats prices but never computes prices, discounts, fees, totals or payment status (architecture §2).

## 4. State

- Server data (catalogue, basket, orders): TanStack Query (`src/app/providers.tsx`, one client per tab).
- Basket: **server-side** for every visitor (D-015); no client store. TanStack Query key `["basket"]` holds the server's answer; every change waits for the server's reply and then writes that reply into the cache (no optimistic updates, D-071).
- Session: TanStack Query key `["session"]` from allauth's session endpoint; the Account menu asks again each time it opens.
- Short-lived browser notes in `sessionStorage` only: the one-time merge result to show after sign-in (cleared at the next sign-in and at sign-out) and a "just signed in" flag; never prices, totals or the basket itself. Zones the basket refused are remembered in memory for the page only.
- Basket writes are sent one at a time, in the order made (`basket-actions.ts`), and a basket read still in flight is cancelled when a write's answer arrives, so an older answer does not replace a newer one. "+" and "−" work out the new quantity when the request is sent, from the last confirmed basket, so quick presses all count.
- Other open tabs of the shop are kept in step through the browser's BroadcastChannel (`basket-broadcast.ts`; event names only, no data): after a basket change they read the basket again, after sign-in they read the session, after sign-out they drop the account's basket and number at once.
- Every lazily loaded part has a fallback if its code can't be downloaded (weak connection, or a new release replaced the file): the message area falls back to a plain live region, the Account panel to a Sign in link, the drawer to the `/basket` page, the delivery-area dialog to a short notice, search suggestions to nothing. No chunk failure reaches the error page.
- Filters and search: URL (`/shop?q=&category=&ordering=&page=`), so pages are shareable and work before the app's JavaScript loads (verified by blocking the bundles).
- Chosen delivery area: the zone slug in `localStorage` (display preference only; fee and time always from the API; the real address is set at checkout).
- Local UI state: React state.

## 5. Mocks

MSW 3 handlers in `src/mocks/handlers.ts` cover only endpoints that exist in the contract, use the shared fixtures in `src/mocks/fixtures/catalogue.ts` (typed with `satisfies` against the generated types, and validated at runtime against `openapi.yaml` by `tests/contract/`), and follow the backend's rules (q 2–100 characters, page checks, 404 past the end). The Playwright stub backend serves the same fixtures; every mocked response carries `X-SokoFresh-Mock: true` and the page shows `MockDataBanner`. The browser worker is loaded inside `useEffect` behind inline `process.env` checks, so production builds contain no MSW code (verified: no `setupWorker` in `.next/static`).

## 6. Errors and loading

`app/error.tsx` (route errors; Next 16 passes `error: unknown` and `retry()`), `app/global-error.tsx` (root-layout failures; inline styles), `app/not-found.tsx`, `app/loading.tsx`. Components: `LoadingState`, `EmptyState` (server) and `ErrorState` (client). Customers only ever see wording from `errors.ts`, never server detail.

## 7. Decisions taken during Phase 3 (reversible, within the approved architecture)

| # | Decision | Reason |
|---|---|---|
| P3-F1 | Fonts self-hosted with `next/font/local` (Fontsource Latin variable files, OFL) instead of `next/font/google` | Build does not depend on reaching Google; same self-hosting result required by ADR-0009 |
| P3-F2 | Static CSP in `next.config.ts` with `script-src 'unsafe-inline'`, no nonces (interim) | Nonces force dynamic rendering for every page and disable PPR/CDN caching (Next.js CSP guide), against NFR-01. All other directives strict. Revisit before launch (R-9): experimental SRI or nonces on dynamic routes only |
| P3-F3 | shadcn/ui components written by hand to the shadcn pattern; `components.json` included | The shadcn registry was unreachable from the build environment; `npx shadcn add` works later |
| P3-F4 | TypeScript 5.9 (not 7) | openapi-typescript 7.13 supports TypeScript 5 only |
| P3-F5 | ESLint 9 (not 10) | `eslint-config-next` 16 is built and tested against ESLint 9 |
| P3-F6 | Generated `schema.d.ts` is committed, with a drift check | Type-checking and builds work without running the generator; CI catches staleness |
| P3-F7 | `/design-system` preview route (404 in production builds) | Visual review and real-browser accessibility scan of every foundation component |
| P3-F8 | Footer, announcement bar and basket count show no placeholder data | Contact details, free-delivery threshold, payment timing and basket count come from APIs (Phases 4–5); the design's values are placeholders (D-7) |

## 8. Decisions taken during Phase 4 (reversible, within the approved architecture)

| # | Decision | Reason |
|---|---|---|
| P4-F1 | Server reads as `"use cache"` functions returning results as values; failures cached ~1 s | Errors thrown from cache functions lose status and code; F-9's 30 s sharing; next visitor retries |
| P4-F2 | Catalogue sections are request-time (`connection()`) inside `<Suspense>`; the shell is prerendered | The build must not depend on Django; one failing section must not break the page |
| P4-F3 | Images only from `MEDIA_ORIGINS` (plus the local backend in development); others dropped | SSRF protection for the image optimiser; storage choice is open (KI-023) |
| P4-F4 | Area picker and suggestion fetcher load on demand (hover/focus) | Kept the first-load JavaScript under the 170 KB budget (167.7 KB) |
| P4-F5 | Add controls stay, but say "not added, ordering opens soon" in one shared message; no browser basket | The server basket is Phase 5 (A-1); never report false success |
| P4-F6 | Placeholder testimonial only outside production builds; the production check fails if it appears | Owner decision D-6 (delete before launch) |
| P4-F7 | Demo notice decided from the zones the header already loads | No extra catalogue calls per page (reviews ARC-3, PERF-4); a store-level demo flag is requested from the backend |
| P4-F8 | Bricolage instanced at weight 800 (22 KB instead of 41 KB) | Only that weight is used (review PERF-6); OFL allows it, no Reserved Font Name |
| P4-F9 | `js-yaml` 4.3.2 as a direct dev dependency (already in the lockfile) | Runtime check of mock responses against `openapi.yaml` (review QA-4); test-only |

## 9. Phase 5: sign-in and basket (reversible, within the approved architecture)

**Sign-in** (`/sign-in`, F-1/F-2): phone number → 6-digit code, through allauth headless (`/_allauth/browser/v1/auth/code/request` and `/confirm`, contract notes in `shared/documentation/CONTRACTS.md`). Cloudflare Turnstile (explicit render, own small loader instead of a package) sends its token in `X-Turnstile-Token`. After a correct code the page shows "Signing you in…", reads the basket once (so the one-time merge warning is kept), then stores the session and does a full page load to the safe return path (`safeReturnPath`: same-origin paths only, checked after URL normalisation). Sign-out from the Account menu resets the basket cache. Sign-up is the same flow (S-1, D-067).

**Basket** (F-3 to F-8): Add buttons render as plain buttons on the server and become live controls once the page is interactive; the live code is split into chunks loaded when the page is idle or on first press (D-072). Quantity stepper, header count and drawer, `/basket` page, warnings (price changed with "Review", limited stock, unavailable, merge result, zone no longer served), free-delivery progress, and "Checkout opens soon" (no checkout in Phase 5). The chosen delivery area is sent to the basket (`PUT /basket/zone`) only when it changes; a zone the basket refuses (4xx) is not sent again, and the browser shows the basket's zone again, unless the visitor has already chosen a newer area, which is then sent. A send that fails for another reason (no connection, 429, 5xx) keeps the choice and is retried up to 3 times (after 5, 10, 15 s). When the basket itself reports the browser's area as `zone_unavailable` (an area that has closed), the browser clears its choice quietly and never sends that area (Stage B R-7); a 422 for a chosen area has its own message ("We don't deliver to that area…").

**Header layout (Stage B R-6):** flex-wrap with `order` classes instead of a fixed grid; the search box has a rem-based basis (`md:flex-[1_1_16rem]`), so at large text it moves to its own row rather than pushing Account and Basket off screen. The Account panel is positioned against the header container.

| # | Decision | Reason |
|---|---|---|
| P5-F1 (D-070) | Turnstile allowed in the CSP (`script-src` and `frame-src https://challenges.cloudflare.com`) on `/sign-in` only; sign-in links are full page loads so the wider CSP never applies elsewhere | Smallest CSP change; nonces and SRI are not possible with Partial Prerendering (KI-015) |
| P5-F2 (D-071) | Confirmed-only basket writes (no optimistic update) | The server decides price, stock and limits; an optimistic count that is then refused would briefly tell the customer something false. Plan F-3 said "optimistic with rollback"; amended |
| P5-F3 (D-072) | Live basket, Account menu and message area loaded as separate chunks; the budget is measured as gzip level 9 of the initial scripts of `/` and `/shop` (`scripts/check-production-build.mjs`) | Keeps first-load JS at 169.3 KB under the 170 KB budget; a real server's gzip level differs slightly (about 170.7 KiB from `next start`, review PERF-6) |
| P6-F1 (D-093) | JS budget measured as first-view Brotli-11 (`scripts/measure-first-view.mjs`, plan §7; 1 kB = 1000 bytes), 170 kB ceiling on `/`, `/shop`, `/meal-kits`. The Add button's stepper (`basket-control.tsx`) loads only when the item is in the basket or on intent (`stepper-loader.ts`); until then the same plain button stays (busy), so focus and the busy state survive the swap | Storefront 172.7 → 164.4 kB; the P5-F3 gzip figure is kept only as "legacy" |
| P6-F2 (KI-036) | Basket reads wait for the sign-in hold, like writes (`basket-query.ts`); the sign-in form lets a read already on the network finish, renews the hold, then confirms the code | A read sent with the guest cookie during the confirmation could delete the new signed-in cookie, or take the one-time merge result |
| P5-F4 (D-073) | Custom cache handler (`src/config/stale-while-revalidate-cache-handler.js`) wrapping Next's default: serves the last good catalogue answer while refreshing in the background (PERF-1) | Visitors no longer wait for Django when the 30 s entry has expired; if the refresh fails, the old entry is served until its expiry and then the error state shows. Stage B R-12: a failed refresh (an entry with `expire` ≤ 5 s) never replaces a good one that has not expired; the good one is kept and a new refresh is tried after 1 s. The handler reads the previous entry before writing, because Next's own `get` waits for a write on the same key |
| P5-F5 | One message area for the whole page (`notice-store.ts`): information messages clear after 10 s, errors stay until dismissed; Escape dismisses. A newer message cancels one still waiting to be shown (50 ms) | One live region avoids repeated or competing announcements |

## 10. Not built yet (by design)

Product detail page (FE-07; needs owner/Architect approval), account deletion (F-11, waits for P5-DEL), checkout, address picker (Google Maps, checkout route only, ADR-0013), order tracking, rider screens, Sentry.

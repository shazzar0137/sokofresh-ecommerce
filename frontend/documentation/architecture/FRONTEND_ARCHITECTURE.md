# Frontend Architecture (as implemented)

_Updated 2026-12-01 (Phase 4 catalogue storefront). Describes the code that exists. Plans and requirements are in `FRONTEND_ANALYSIS_2026-11.md`; decisions in ADR-0001, 0004, 0009, 0011, 0013._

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

Next.js 16 options kept from `create-next-app`: `cacheComponents`, `partialPrefetching`, Tailwind through `@tailwindcss/turbopack`. Also `poweredByHeader: false`, `reactStrictMode`, `images.qualities: [75]` (required in Next 16), AVIF/WebP. Redirect `/search` → `/shop` (keeps the query). `turbopack.resolveAlias` maps `msw/browser` to a stub for the server build (MSW's browser module has no Node build, which broke `npm run dev`; the `default` condition works but is not in the documented list, review ARC-10).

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

Delivery (`src/features/delivery/`): area picker (button + lazily loaded Radix dialog), `localStorage` store holding only the zone slug, wording helpers (fast zones show the API's range, slot zones never show minutes, A-12). Cart (`src/features/cart/`): `BASKET_AVAILABLE = false` until Phase 5 and the shared "not added" notice.

The frontend formats prices but never computes prices, discounts, fees, totals or payment status (architecture §2).

## 4. State

- Server data (catalogue, basket, orders): TanStack Query (`src/app/providers.tsx`, one client per tab).
- Basket: **server-side** for every visitor (D-015); no client store.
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

## 9. Not built yet (by design)

Product detail page (FE-07), basket (Phase 5), sign-in, checkout, address picker (Google Maps, checkout route only, ADR-0013), order tracking, rider screens, Sentry. Header links to Shop / Meal kits and the account entry (D-13) are follow-ups (review UX-7).

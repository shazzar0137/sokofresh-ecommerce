# Frontend Security

_Updated 2026-12-06 (Phase 5: sign-in and basket). Project policy: `../../../SECURITY.md`; backend controls: `backend/documentation/security/SECURITY.md`. Independent review: `../quality/FRONTEND_REVIEW_REPORT.md`._

The browser is untrusted. The frontend never decides prices, stock, fees, totals, payment status or permissions; hiding a button is never access control. Client-side validation (Zod) is a convenience only; Django validates everything again.

## Controls in place, and the test that proves each

| Control | Implementation | Verified by |
|---|---|---|
| Content Security Policy | `src/config/security-headers.ts` via `next.config.ts` `headers()`: `default-src 'self'`, `script-src-attr 'none'` (blocks inline event handlers such as `onerror=`), `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `connect-src 'self'`, no third-party hosts, no `unsafe-eval` in production. **Phase 5:** `/sign-in` only also allows `https://challenges.cloudflare.com` in `script-src` and `frame-src` (Turnstile, D-070); sign-in links are full page loads, so other pages never run with the wider policy | `tests/unit/security-headers.test.ts`; e2e "security headers" and "no CSP violations" |
| Clickjacking | `frame-ancestors 'none'` + `X-Frame-Options: DENY` | same |
| MIME sniffing, referrer, features | `nosniff`, `strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, payment, USB off; geolocation self only) | same |
| HSTS | Sent when `NEXT_PUBLIC_SITE_URL` is `https://` (1 year, no preload yet). Production builds and servers **require** an https `NEXT_PUBLIC_SITE_URL` (only `localhost`/`127.0.0.1` may use http, for local test builds), so HSTS cannot be dropped by a missing variable | `tests/unit/site-url.test.ts`, `next-config.test.ts` |
| Framework fingerprint | `poweredByHeader: false` | e2e |
| XSS | React escapes all text; ESLint `react/no-danger` is an error; search terms rendered as text | `tests/component/pages.test.tsx`; e2e search test (no `<img>`, no dialog) |
| CSRF | `X-CSRFToken` from the `csrftoken` cookie on every unsafe method; bootstrap via allauth config; Django enforces | `tests/integration/api-client.test.ts`, `tests/unit/csrf.test.ts` |
| Session | Django's HttpOnly session cookie; the frontend never reads or stores tokens. The only `localStorage` value is the chosen delivery-area slug (validated as a slug, ≤80 characters, compared only with slugs from the API) | code review; `tests/component/delivery-picker.test.tsx` |
| Image optimiser (SSRF) | Remote images only from `MEDIA_ORIGINS` (https; plus the local backend in development only, with `dangerouslyAllowLocalIP` on only there); `localPatterns: []` so `/_next/image?url=/api/v1/…` is refused; the mapper drops any other image URL before rendering | `tests/unit/media-origins.test.ts`, `next-config.test.ts`, `catalogue-mappers.test.ts`; e2e (allowed host accepted, other host 400); security review probes (127.0.0.1, 169.254.169.254, `@` tricks, look-alike hosts: all 400) |
| Shared server cache | Cache functions take only the parsed query; the server client sends no cookies or visitor headers; failures cached ~1 s. Inputs that form cache keys are bounded (q ≤100 characters, validated slugs, page ≤9999) and an unknown category never reaches the products API. Remaining flood risk (unique `q` values) is for edge rate limiting (KI-014) | `tests/integration/catalogue-server.test.tsx`; security review flood test (memory bounded) |
| Store-settings links | Footer links are built only from values that make a safe, working link (`wa.me`/`tel:` need ≥9 digits; `mailto:` needs a plain address, no `?`/`&`); `javascript:` can never become the scheme | `tests/component/layout.test.tsx` |
| Client-side authority | Prices, discounts, savings, stock, fees and totals are shown as sent by the API (checked, never computed); items with invalid prices are not listed. The basket lives only on the server; the browser shows only the server's confirmed answer (no optimistic count, D-071); an unknown total is said in words, never worked out | mapper unit tests; `tests/component/basket.test.tsx`; e2e basket spec |
| Sign-in (Phase 5) | allauth headless phone + code; Turnstile token in `X-Turnstile-Token`; the code is never logged or stored by the frontend; full phone numbers are never shown after sign-in (the Account menu shows allauth's masked `user.display`); rate-limit messages are neutral (they do not say whether a number has an account); the error box and wait times come from the server's answer | `tests/unit/allauth.test.ts`; `tests/component/sign-in.test.tsx`, `phase5-edge-cases.test.tsx`; e2e basket spec (sign-in, robot-check refusal, merge) |
| Sign-in hold (Stage A FE-2, D-087) | While a code is confirmed, basket changes in every tab wait (a change sent with the old guest cookie could land in the wrong basket or sign the customer out). `localStorage` holds only an expiry time and a random tab id; it expires by itself (20 s, renewed once for the basket read), a value further ahead is ignored and removed, and only the tab that set it ends it | `tests/component/phase5-frontend-review.test.tsx`; real-backend e2e with a second tab |
| Privacy notice (D-080) | Shown on the phone step before the number is sent and read with the Send button. The policy link comes from `NEXT_PUBLIC_PRIVACY_POLICY_URL` (site path or https only; `//` and `/\\` refused); plain words until the policy exists | `tests/component/sign-in.test.tsx`, `tests/unit/privacy-policy-url.test.ts` |
| Return path after sign-in | `safeReturnPath` accepts only same-origin paths, checked **after** URL normalisation (`/\\evil.com`, `/%2F%2Fevil.com`, tabs and newlines are refused; review SEC-1, High, fixed); sign-in and API paths are refused also when encoded or in capitals (re-review RR-9) | `tests/unit/return-path.test.ts` |
| Session cache after sign-out | Sign-out sets the session to signed out, resets the basket query and forgets any kept merge result, so nothing of the previous customer's basket is shown | component tests |
| Browser storage | `localStorage`: delivery-area slug only. `sessionStorage`: the one-time merge result (counts and item slugs from the server; cleared at the next sign-in and at sign-out) and a "just signed in" flag. Refused zones are kept in memory only. No tokens, codes, phone numbers or prices | code review; `tests/unit/phase5-helpers.test.ts` |
| Same-origin API | Rewrites only `/api/v1/:path*` and `/_allauth/:path*` to a validated `BACKEND_ORIGIN` (no credentials, path or query allowed in it) | `tests/unit/backend-origin.test.ts`; manual stub-backend check |
| Secrets | None in the frontend. `BACKEND_ORIGIN` is server-only; `NEXT_PUBLIC_*` values are public and documented in `.env.example`; `.env*.local` ignored | review |
| Error detail | Customers see only wording from `src/api/errors.ts`; server errors keep only a digest. Server logs for catalogue failures carry status and code only (no URLs with search terms, no bodies) | component and integration tests |
| Mock data | MSW only in `next dev` with an explicit flag (a server-side stub stands in for `msw/browser` so the development build compiles); the Playwright stub backend is referenced only by `playwright.config.ts`; production bundles contain no MSW code. The worker file `public/mockServiceWorker.js` is not committed (generated by `npm run dev`); production builds answer 404 for it as a safety net; builds must come from a clean checkout | `tests/unit/production-switches.test.tsx`; `npm run check:production` in CI (fails if the file exists, if any spelling of its path is served, or if MSW code is bundled) |
| Third-party scripts | None; no trackers. Google Maps (ADR-0013) will be allowed in the CSP for the checkout route only; the Phase 4 area picker is a list, no map | e2e "no request leaves the storefront's own origin" (home, picker, shop, meal kits) |
| Dependencies | Exact versions, lockfile, `npm ci --ignore-scripts` in CI, `npm audit --audit-level=high` | CI |
| CI | Read-only permissions, actions pinned to commit SHAs, no credentials persisted | workflow review |

## Accepted interim risk

**R-9, CSP allows inline scripts.** Without per-request nonces Next.js needs `script-src 'unsafe-inline'` for its bootstrap scripts, so the CSP does not block an injected inline script. It still blocks scripts from other origins, framing, plugins and `<base>` hijacking. React's escaping and the `no-danger` lint rule are the main XSS defences. Before launch, choose between Next.js's experimental SRI (hash-based, keeps static pages) or nonces on dynamic routes only, and re-test.

## Phase 5 review notes (recorded, not fixed)

- **SEC-4 (Low):** case variants of `/sign-in` (e.g. `/SIGN-IN`) also receive the wider Turnstile CSP; those paths answer 404, so nothing runs there.
- **INFO-1 to INFO-4:** informational notes from the security review (see `../quality/PHASE_5_FRONTEND_REVIEW.md`).
- **KI-028 (backend note):** the frontend refetches the basket after sign-in; it does not block basket writes in other tabs while the code is being confirmed (rare race, accepted for Phase 5).

## Notes for the backend (production)

**Server-rendered catalogue calls (KI-022, open).** The Next.js server calls `BACKEND_ORIGIN` directly. With production Django settings a plain `http://` origin is redirected to HTTPS and the call fails (sections show their error state). Before deployment: HTTPS between the two, or a documented trusted internal path, decided with KI-014.

**Client IP and HTTPS flag (KI-014, deployment blocker).** Reconfirmed in the Phase 4 security review: a client-sent `X-Forwarded-For` reaches Django unchanged through the rewrite. The Next.js rewrite neither adds the visitor's IP to `X-Forwarded-For` nor removes client-sent `X-Forwarded-For` / `X-Forwarded-Proto` / `Forwarded` / `X-Real-IP`; it only overwrites `X-Forwarded-Host`. Django's trusted-proxy count and `SECURE_PROXY_SSL_HEADER` must therefore be designed for the real chain (e.g. Cloudflare → Next.js → Django: client IP from `CF-Connecting-IP`, edge strips client-sent forwarding headers, Django reachable only from Next.js) and tested before deployment.


Through the rewrite Django receives `Host` = its own internal host, the browser's `Origin`, and `X-Forwarded-Host` = the storefront host. Production must therefore set `DJANGO_ALLOWED_HOSTS` to include the backend's internal host name and `DJANGO_CSRF_TRUSTED_ORIGINS` to the storefront origin (e.g. `https://sokofresh.co.ke`).

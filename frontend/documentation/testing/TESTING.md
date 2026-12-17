# Frontend Testing

_Updated 2026-12-06 (Phase 5). Strategy (authority): `docs/testing/TESTING_STRATEGY.md`. Results of each run are reported in `documentation/quality/FRONTEND_REVIEW_REPORT.md` and the phase completion report, never assumed._

## Layers

| Layer | Tool | Location | Runs against |
|---|---|---|---|
| Unit | Vitest | `tests/unit/` | Functions: money, phone normaliser (shared fixtures), backend origin, CSP/headers, CSRF, error parsing, retry policy, `cn()`, colour-token contrast |
| Component | Vitest + React Testing Library (jsdom) | `tests/component/` | Components and pages, including React Hook Form + Zod with the form fields |
| Integration | Vitest + MSW | `tests/integration/` | The real API client over intercepted HTTP: problem details, proxy HTML errors, network failure, timeout, cancellation, CSRF bootstrap; TanStack Query with UI states. **Phase 4:** the catalogue Server Components (shop, meal kits, hero, header, footer, demo notice) rendered with MSW standing in for Django, including 503 with Retry-After, 429, network failure, 404 past the end, dropped invalid items; the cache-lifetime policy (30 s / ~1 s) |
| Phase 5 sign-in and basket | Vitest + MSW | `tests/unit/allauth.test.ts`, `return-path.test.ts`, `phase5-helpers.test.ts`, `stale-while-revalidate-cache-handler.test.ts`; `tests/component/sign-in.test.tsx`, `basket.test.tsx`, `phase5-edge-cases.test.tsx` | allauth responses (401 = signed out or code sent, 409 = code expired, 429 with Retry-After), safe return paths incl. encoded and dot-segment tricks, merge-notice store, line limits; sign-in steps, focus, countdown, Turnstile expiry/error/script failure, server `invalid_phone`, resend 429; basket add/change/remove, every refusal code (`insufficient_stock`, `quantity_limit`, `basket_full`, `rate_limited`), price review, merge and `zone_unavailable` warnings, a refused zone sent once, session expiry shown in the Account menu |
| Phase 5 Stage B round 1 | Vitest + MSW, Playwright | `tests/component/phase5-frontend-review.test.tsx`, `basket.test.tsx`, `sign-in.test.tsx`; `tests/unit/stale-while-revalidate-cache-handler.test.ts`; `tests/e2e/responsive.spec.ts`, `basket.spec.ts` | R-6 header at 200% text at 768/1024/1280 (`elementFromPoint` on Account and Basket, panel on screen); R-7 closed zone: no `PUT /basket/zone`, correct note (component and e2e); R-8 last area reachable at 360 px / 200%; R-11 sign-in hold renewed during an 18 s confirm (fake clock); R-12 good cache entry kept after a failed refresh; R-13 focus after hiding the merge note, one Escape per action, kit button names, merge counts. Each fails without its fix |
| Phase 5 specialist review | Vitest + MSW | `tests/component/phase5-frontend-review.test.tsx`; FR tests in `sign-in.test.tsx` | Failed refresh keeps the basket (FR-2), double code submit (FR-3), temporary zone failure retried (FR-4), confirm-step 429 wording (FR-6), offline basket (FR-7), quick presses on two cards and held Enter (FR-8), errors kept until dismissed (FR-9), signed in elsewhere while typing (FR-10). Each was checked to fail without its fix |
| Contract (runtime) | Vitest + js-yaml | `tests/contract/` | Every MSW mock response (catalogue, basket and allauth) validated against `shared/contracts/openapi.yaml` (required fields, types, nullability, enums, lengths, ranges, no extra fields); a self-test proves the validator catches drift |
| Accessibility (fast) | axe-core in jsdom | `tests/accessibility/` | WCAG 2.2 A/AA rules except colour contrast (needs a real browser) |
| Contract | openapi-typescript `--check` | `npm run api:check` | `src/api/schema.d.ts` vs `shared/contracts/openapi.yaml` |
| End-to-end | Playwright | `tests/e2e/` | A **production build** with the stub backend (`tests/e2e/support/stub-backend.mjs`, same fixtures as MSW): navigation, fonts, safe search rendering, security headers, no third-party requests. **Phase 4** (`catalogue.spec.ts`): home with API data, category tabs, URL state with refresh and back, Swahili search, suggestions by keyboard through the rewrite, empty/1-letter/404/redirect cases, loading state (slow stub), 503 and dropped-connection states, Add never claims success, sold-out, prices, image allow-list through the optimiser, area picker (search, choose, persists, keyboard, focus return), no foreign requests; works with the app bundles blocked |
| Basket and sign-in (Phase 5) | Playwright | `tests/e2e/basket.spec.ts` | Against the stub backend, which keeps one session per `sessionid` cookie, checks CSRF and rotates both cookies at sign-in and sign-out like Django: add, stepper, drawer, `/basket`, price review, limits, sign-in with a stand-in Turnstile (incl. refusal then a fresh widget), merge notice after sign-in, sign-out, return path, a blocked basket chunk (page keeps working), account panel at 360 px, axe and reflow checks; **each lazily loaded part blocked in turn** (message area, drawer, Account panel, delivery dialog: FR-1); **release gate at 360/390/768/1024/1280/1440**: open drawer, Account menu, both sign-in steps and `/basket` with an item, no sideways scroll, nothing off screen, stepper buttons ≥ 24 px |
| Real backend (opt-in) | Playwright | `tests/e2e/real-backend.spec.ts` | `E2E_BACKEND_ORIGIN=http://127.0.0.1:8000` against Django with `seed_demo_catalogue --with-store-settings`: real catalogue, demo notice, search, suggestions, zones, 404, **guest basket (Phase 5)**; runs in Real-stack CI. **Sign-in in Real-stack CI (Stage A FE-1):** with the backend's CI-only simulated SMS under production settings (`E2E_SMS_LOG` points at its private file), the spec signs in three times for one number: guest basket combined with the notice, sign-out to an empty guest basket, second sign-in without doubling, a later guest item combined into one line; a second test checks that another tab's change waits during sign-in (FE-2). The two run one after the other; the code is matched on the masked number only. Without `E2E_SMS_LOG` they are skipped locally, and **fail under CI** (Stage B R-9), so Real-stack CI can't pass without signing in. Local runs: the backend allows 50 code requests per address per day; many repeated runs hit it ("Too many codes…"), and the counters in the local database have to be cleared. The settings are never changed |
| Visual regression | Playwright `toHaveScreenshot` | `tests/e2e/visual.spec.ts` | Home, shop, meal kits at 360/768/1280. Baselines per environment (`…-local.png`, `…-ci.png`); CI writes missing CI baselines and uploads them as the `visual-baselines-ci` artifact, to be committed |
| Accessibility (real browser) | @axe-core/playwright | `tests/e2e/accessibility.spec.ts` | Every page incl. colour contrast; one h1 and one main; 24 px targets; reflow at 320 px |
| Responsive | Playwright | `tests/e2e/responsive.spec.ts` | 360, 390, 768, 1024, 1280, 1440 px: no horizontal scroll, header arrangement incl. area picker, 20/80 px margins, catalogue grid 2/3/4/5 columns, 72/44 px hero, card price/button at 320–360 px, CLS < 0.1 while the header streams, 360 px with 200% text |

Shared fixtures: `shared/test-fixtures/phone-numbers.json` (also used by the backend); `src/mocks/fixtures/catalogue.ts` (MSW and the stub backend; includes deliberately bad data: a negative price, an old price lower than the price, a sold-out kit item, a photo on the test media host). Stub search terms `fail-503`, `fail-network` and `slow…` trigger failures and delays. Any request without an MSW handler fails a Vitest test (`onUnhandledFrame: "error"`), so no test touches a real network.

## Running

```powershell
cd C:\Users\danie\OneDrive\Documents\sokofresh-ecommerce\frontend
npm test                    # Vitest suites
npm run test:coverage       # with coverage
npx playwright install chromium   # once
npm run test:e2e            # builds, starts on port 3100, runs Playwright
# against your local Django (seeded): set E2E_BACKEND_ORIGIN=http://127.0.0.1:8000 first
npx playwright test visual --update-snapshots   # after an intended visual change; review the images
```

Playwright reuses a server already running on port 3100 when not in CI; stop old servers first if results look stale. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` can point at an installed Chromium on machines that cannot download browsers.

## JavaScript budget (Phase 6, D-094)

`npm run check:production` (after `npm run build`) measures first-view JavaScript with `scripts/measure-first-view.mjs`. It follows plan §7:
- every same-origin script loaded without interaction until the network has been idle for 3 s, at 360 px;
- chunks loaded after the load event or on idle count; prefetches are excluded and reported;
- each file is compressed with Brotli-11; 1 kB = 1000 bytes.

It fails above **170 kB** on `/`, `/shop` and `/meal-kits`, and reports `/basket` and `/sign-in`. The stub backend is started when nothing answers at `BACKEND_ORIGIN`. To look at a single page: `node scripts/measure-first-view.mjs http://localhost:3999 /shop` (add `DETAIL=1` for per-file sizes). Measured with an empty basket (first visit).

## CI

`.github/workflows/frontend-ci.yml`: lint, type check, contract drift check, Vitest with coverage, production build and production check (JS budget, no MSW, no placeholder testimonial), `npm audit --audit-level=high`, then Playwright (Chromium, desktop and Pixel 7 projects; flaky tests fail the run). The HTML report and the CI visual baselines are uploaded. `real-stack-ci.yml` seeds the demo catalogue (development settings, throw-away database) and checks the catalogue through the Next.js rewrite.

## Not yet in place

- **CI visual baselines committed:** the first CI run produced them (artifact `visual-baselines-ci`); until they are committed, CI writes rather than compares (owner action).
- **Sign-in under production settings in CI** (ARC-3): needs a simulated SMS backend that CI can read under production settings (backend request FB-6).
- **Remaining review gaps:** the 50-line `basket_full` limit is checked through the API mock with a direct response, not by filling a real basket (the fixture has too few items).
- **WebKit (iOS Safari)** project: Chromium only for now.
- **Manual checks before launch:** keyboard-only purchase flow, TalkBack and VoiceOver (announcements were checked through the DOM only), a real mid-range Android over 4G.

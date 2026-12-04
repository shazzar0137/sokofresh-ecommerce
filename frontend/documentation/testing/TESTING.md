# Frontend Testing

_Updated 2026-12-01 (Phase 4). Strategy (authority): `docs/testing/TESTING_STRATEGY.md`. Results of each run are reported in `documentation/quality/FRONTEND_REVIEW_REPORT.md` and the phase completion report, never assumed._

## Layers

| Layer | Tool | Location | Runs against |
|---|---|---|---|
| Unit | Vitest | `tests/unit/` | Functions: money, phone normaliser (shared fixtures), backend origin, CSP/headers, CSRF, error parsing, retry policy, `cn()`, colour-token contrast |
| Component | Vitest + React Testing Library (jsdom) | `tests/component/` | Components and pages, including React Hook Form + Zod with the form fields |
| Integration | Vitest + MSW | `tests/integration/` | The real API client over intercepted HTTP: problem details, proxy HTML errors, network failure, timeout, cancellation, CSRF bootstrap; TanStack Query with UI states. **Phase 4:** the catalogue Server Components (shop, meal kits, hero, header, footer, demo notice) rendered with MSW standing in for Django, including 503 with Retry-After, 429, network failure, 404 past the end, dropped invalid items; the cache-lifetime policy (30 s / ~1 s) |
| Contract (runtime) | Vitest + js-yaml | `tests/contract/` | Every MSW mock response validated against `shared/contracts/openapi.yaml` (required fields, types, nullability, enums, lengths, ranges, no extra fields); a self-test proves the validator catches drift |
| Accessibility (fast) | axe-core in jsdom | `tests/accessibility/` | WCAG 2.2 A/AA rules except colour contrast (needs a real browser) |
| Contract | openapi-typescript `--check` | `npm run api:check` | `src/api/schema.d.ts` vs `shared/contracts/openapi.yaml` |
| End-to-end | Playwright | `tests/e2e/` | A **production build** with the stub backend (`tests/e2e/support/stub-backend.mjs`, same fixtures as MSW): navigation, fonts, safe search rendering, security headers, no third-party requests. **Phase 4** (`catalogue.spec.ts`): home with API data, category tabs, URL state with refresh and back, Swahili search, suggestions by keyboard through the rewrite, empty/1-letter/404/redirect cases, loading state (slow stub), 503 and dropped-connection states, Add never claims success, sold-out, prices, image allow-list through the optimiser, area picker (search, choose, persists, keyboard, focus return), no foreign requests; works with the app bundles blocked |
| Real backend (opt-in) | Playwright | `tests/e2e/real-backend.spec.ts` | `E2E_BACKEND_ORIGIN=http://127.0.0.1:8000` against Django with `seed_demo_catalogue --with-store-settings`: real catalogue, demo notice, typo-tolerant search, sort order, suggestions, zones, 404. Not in CI yet: with production Django settings server-side calls are redirected to HTTPS (KI-022) |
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

## CI

`.github/workflows/frontend-ci.yml`: lint, type check, contract drift check, Vitest with coverage, production build and production check (JS budget, no MSW, no placeholder testimonial), `npm audit --audit-level=high`, then Playwright (Chromium, desktop and Pixel 7 projects; flaky tests fail the run). The HTML report and the CI visual baselines are uploaded. `real-stack-ci.yml` seeds the demo catalogue (development settings, throw-away database) and checks the catalogue through the Next.js rewrite.

## Not yet in place

- **CI visual baselines committed:** the first CI run produced them (artifact `visual-baselines-ci`); until they are committed, CI writes rather than compares (owner action).
- **Real-backend spec in CI:** blocked by KI-022 (server-to-server HTTPS).
- **WebKit (iOS Safari)** project: Chromium only for now.
- **Manual checks before launch:** keyboard-only purchase flow, TalkBack and VoiceOver (announcements were checked through the DOM only), a real mid-range Android over 4G.

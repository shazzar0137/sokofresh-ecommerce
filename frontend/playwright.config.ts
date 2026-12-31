import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a production build (`next build && next start`),
 * so security headers, rewrites and static rendering are tested as shipped.
 * A small stub stands in for Django (tests/e2e/support/stub-backend.mjs): it
 * serves the shared, schema-typed catalogue fixtures and echoes other paths
 * for the rewrite tests. The real Django API is exercised by the Real-stack CI
 * job and by the local checks recorded in the Phase 4 completion report.
 *
 * Visual baselines (visual.spec.ts) live in tests/e2e/__screenshots__, one set
 * per environment (see snapshotPathTemplate). Update after an intended visual
 * change with `npx playwright test visual --update-snapshots` and review the images.
 *
 * NEXT_PUBLIC_SHOW_DESIGN_SYSTEM=true exposes /design-system in this test build
 * only (it is a 404 in real production builds).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100);
const STUB_BACKEND_PORT = Number(process.env.STUB_BACKEND_PORT ?? 8765);
// Reuse an already running server only when asked (E2E_REUSE=1), so a stale
// `next dev` on the same port is never tested by mistake (review QA-13).
const reuse = process.env.E2E_REUSE === "1";

// Optional: use an already-installed Chromium instead of Playwright's download
// (for machines without internet access to the browser CDN). CI uses `npx playwright install`.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
const baseURL = `http://localhost:${PORT}`;
// Optional: run against a real Django instead of the stub (real-backend.spec.ts), e.g.
// E2E_BACKEND_ORIGIN=http://127.0.0.1:8000 after `manage.py seed_demo_catalogue --with-store-settings`.
const realBackend = process.env.E2E_BACKEND_ORIGIN || undefined;
const backendOrigin = realBackend ?? `http://127.0.0.1:${STUB_BACKEND_PORT}`;
// Real-stack CI runs Django with its production settings, which expect the TLS
// edge's X-Forwarded-Proto on browser requests: E2E_SIMULATE_TLS_EDGE=1 adds it
// to every browser request, as Cloudflare / the host proxy will (D-061, KI-014).
const simulateTlsEdge = process.env.E2E_SIMULATE_TLS_EDGE === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  // Baselines differ by machine (font rasterisation), so CI and local runs keep their own:
  // …-linux-ci.png (made on the GitHub runner, uploaded as the "visual-baselines-ci"
  // artifact the first time) and …-linux-local.png (made in a developer environment).
  // CI never writes screenshots during the test run (Playwright's default would write
  // missing ones and pass); only the explicit generate step does (re-review of KI-016).
  updateSnapshots: process.env.CI ? "none" : "missing",
  snapshotPathTemplate: `{testDir}/__screenshots__/{testFileName}/{arg}-{projectName}-{platform}-${process.env.CI ? "ci" : "local"}{ext}`,
  expect: {
    // Small rendering differences between machines (anti-aliasing) are tolerated;
    // layout, colour or content changes are not.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: "disabled", caret: "hide" },
  },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // A test that only passes on retry fails the run instead of hiding (QA-13).
  failOnFlakyTests: Boolean(process.env.CI),
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: { executablePath },
    ...(simulateTlsEdge ? { extraHTTPHeaders: { "X-Forwarded-Proto": "https" } } : {}),
  },
  projects: [
    { name: "chromium-desktop", use: { ...devices["Desktop Chrome"] } },
    // Mid-range Android phone size (NFR-03); Chromium engine as on Chrome/Samsung Internet.
    { name: "chromium-mobile", use: { ...devices["Pixel 7"] } },
  ],
  // Fixture-based specs need the stub; the real-backend spec needs Django.
  testIgnore: realBackend ? ["**/catalogue.spec.ts", "**/visual.spec.ts", "**/rewrites.spec.ts", "**/payment.spec.ts"] : ["**/real-backend.spec.ts"],
  webServer: [
    {
      // Stand-in for Django, to prove the /api/v1 and /_allauth rewrites (QA-6).
      command: `node tests/e2e/support/stub-backend.mjs`,
      port: STUB_BACKEND_PORT,
      reuseExistingServer: reuse,
      env: { STUB_BACKEND_PORT: String(STUB_BACKEND_PORT) },
    },
    {
      command: `npm run build && npm run start -- -p ${PORT}`,
      url: baseURL,
      reuseExistingServer: reuse,
      timeout: 240_000,
      env: {
        BACKEND_ORIGIN: backendOrigin,
        NEXT_PUBLIC_SITE_URL: baseURL,
        NEXT_PUBLIC_SHOW_DESIGN_SYSTEM: "true",
        NEXT_TELEMETRY_DISABLED: "1",
        // The fixture photo's host (never contacted: it does not resolve). Lets the e2e tests
        // check the allow-listed image path end to end (review QA-2).
        MEDIA_ORIGINS: "https://media.example.test",
        // Cloudflare's published "always passes" test site key (Phase 5 sign-in). The
        // Turnstile script itself is answered by a stand-in in the tests (basket.spec.ts).
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
        // Not a real key: the Maps script is answered by a stand-in in the tests
        // (support/fake-google-maps.js), so Google is never called.
        NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: "e2e-not-a-real-key",
        // The storefront server key (D-061), when the real backend expects one.
        ...(process.env.STOREFRONT_SERVER_KEY ? { STOREFRONT_SERVER_KEY: process.env.STOREFRONT_SERVER_KEY } : {}),
      },
    },
  ],
});

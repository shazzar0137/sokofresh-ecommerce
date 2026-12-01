import { existsSync } from "node:fs";

import { expect, test } from "@playwright/test";

/**
 * Visual regression baselines (KI-016) for the Phase 4 storefront at the
 * agreed widths, with the fixed stub data. A change in layout, colour or
 * content fails the test; intended changes are accepted by updating the
 * baselines (`npx playwright test visual --update-snapshots`) and reviewing
 * the new images in the pull request.
 *
 * A missing baseline is never a silent pass (re-review): it is reported as a
 * labelled skip. CI baselines (…-ci.png) are made by the "Generate CI visual
 * baselines" step and must be committed from its artifact (KI-016).
 */
const WIDTHS = [360, 768, 1280];
const PAGES = [
  ["home", "/"],
  ["shop", "/shop"],
  ["meal-kits", "/meal-kits"],
] as const;

test.describe("visual baselines", () => {
  test.skip(({ isMobile }) => isMobile, "Widths are set explicitly on the desktop project");

  for (const [name, path] of PAGES) {
    for (const width of WIDTHS) {
      test(`${name} at ${width}px`, async ({ page }, testInfo) => {
        const file = `${name}-${width}.png`;
        const missing = !existsSync(testInfo.snapshotPath(file, { kind: "screenshot" }));
        test.skip(
          missing && testInfo.config.updateSnapshots === "none",
          `No baseline for this environment yet (${file}); generate and commit it (KI-016)`,
        );
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByRole("main").locator("[role=status][aria-live]")).toHaveCount(0); // no loading skeletons left
        await expect(page).toHaveScreenshot(file, { fullPage: true });
      });
    }
  }
});

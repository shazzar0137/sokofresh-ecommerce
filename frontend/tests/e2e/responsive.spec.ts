import { expect, test } from "@playwright/test";

/**
 * Responsive behaviour at the agreed widths (frontend analysis §5):
 * 360, 390 (design mobile frame), 768, 1024, 1280, 1440 (design desktop frame).
 */
const VIEWPORTS = [
  { width: 360, height: 780, grid: 2, inlineSearch: false },
  { width: 390, height: 844, grid: 2, inlineSearch: false },
  { width: 768, height: 1024, grid: 3, inlineSearch: true },
  { width: 1024, height: 768, grid: 3, inlineSearch: true },
  { width: 1280, height: 800, grid: 5, inlineSearch: true },
  { width: 1440, height: 900, grid: 5, inlineSearch: true },
] as const;

test.describe("responsive layout", () => {
  test.skip(({ isMobile }) => isMobile, "Viewport sizes are set explicitly on the desktop project");

  for (const vp of VIEWPORTS) {
    test(`${vp.width}px: no horizontal scroll, header and grid follow the design`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const path of ["/", "/shop", "/shop?q=zzzz", "/meal-kits", "/basket", "/design-system"]) {
        await page.goto(path);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(0);
      }

      await page.goto("/");
      // Measure once the streamed header (announcements, area picker) is in place.
      await expect(page.getByRole("banner").getByRole("button", { name: /Delivery area/ })).toBeVisible();
      const logo = await page.getByRole("link", { name: "SokoFresh home" }).boundingBox();
      const search = await page.getByRole("search").boundingBox();
      const basket = await page.getByRole("banner").getByRole("button", { name: /^Basket, \d+ items?$/ }).boundingBox();
      expect(logo && search && basket).toBeTruthy();
      if (vp.inlineSearch) {
        // Desktop/tablet: logo · search · basket on one row.
        expect(Math.abs(search!.y + search!.height / 2 - (logo!.y + logo!.height / 2))).toBeLessThan(12);
        expect(search!.x).toBeGreaterThan(logo!.x + logo!.width);
        expect(basket!.x).toBeGreaterThan(search!.x + search!.width - 1);
      } else {
        // Phone: logo and basket on one row, search full width underneath.
        expect(search!.y).toBeGreaterThan(logo!.y + logo!.height);
        expect(Math.abs(basket!.y - logo!.y)).toBeLessThan(24);
        expect(search!.width).toBeGreaterThan(vp.width - 2 * 32 - 2);
      }

      // Page side margins: 20 px on phones up to 80 px on the 1440 desktop frame.
      const margin = logo!.x;
      if (vp.width <= 390) expect(margin).toBe(20);
      if (vp.width === 1440) expect(margin).toBe(80);

      // The real catalogue grid: 2 columns on phones, 3 on tablets, 4 from 1024, 5 from 1280.
      await page.goto("/shop");
      const shopColumns = await page
        .getByRole("list", { name: "Products" })
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      expect(shopColumns).toBe(vp.width >= 1280 ? 5 : vp.width >= 1024 ? 4 : vp.width >= 768 ? 3 : 2);

      // Delivery area: in the header row from 1024, on its own row below that.
      await page.goto("/");
      await expect(page.getByRole("banner").getByRole("button", { name: /Delivery area/ })).toBeVisible();
      const area = await page.getByRole("banner").getByRole("button", { name: /Delivery area/ }).boundingBox();
      if (vp.width >= 1024) expect(Math.abs(area!.y + area!.height / 2 - (logo!.y + logo!.height / 2))).toBeLessThan(12);
      else expect(area!.y).toBeGreaterThan(logo!.y + logo!.height - 1);

      // Product grid columns on the design-system preview.
      await page.goto("/design-system");
      const grid = page.locator("#products ul").last();
      const columns = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      expect(columns).toBe(vp.grid);
    });
  }

  for (const width of [320, 360]) {
    test(`${width}px: card price is fully visible and the button stays inside the card, even with a 4-digit price (UX-7)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/design-system");
      await expect(page.locator("#products article")).toHaveCount(4);
      // Wait until the cards are laid out; measuring earlier reads zero sizes and passes falsely.
      for (const card of await page.locator("#products article").all()) await expect(card).toBeVisible();
      // Measured in the page in one go (no per-element round trips).
      const overflows = await page.locator("#products").evaluate((section) =>
        [...section.querySelectorAll("article")].map((card) => {
          const c = card.getBoundingClientRect();
          const b = card.querySelector("button")!.getBoundingClientRect();
          // The current price text (first span of the price line).
          const price = card.querySelector("p.flex > span")!.getBoundingClientRect();
          const sameRow = price.bottom > b.top && price.top < b.bottom;
          return {
            name: card.querySelector("h3")?.textContent,
            width: c.width,
            left: b.left - c.left,
            right: c.right - b.right,
            // Negative when the price runs under the button.
            priceGap: sameRow ? b.left - price.right : 0,
          };
        }),
      );
      for (const o of overflows) {
        expect(o.width, `${o.name} card has no size`).toBeGreaterThan(100);
        expect(o.left, `${o.name} button sticks out on the left`).toBeGreaterThanOrEqual(0);
        expect(o.right, `${o.name} button sticks out on the right`).toBeGreaterThanOrEqual(0);
        expect(o.priceGap, `${o.name} price is hidden under the button`).toBeGreaterThanOrEqual(0);
      }
    });
  }

  test("hero headline uses the design's 72 px at 1440 and 44 px at 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const h1 = page.getByRole("heading", { level: 1 });
    expect(await h1.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(72, 0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await h1.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(44, 0);
  });
});

test("the header keeps its size while store settings stream in (no layout shift)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const shifts = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let total = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
            if (!entry.hadRecentInput) total += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => resolve(total), 1500);
      }),
  );
  // "Good" Cumulative Layout Shift is below 0.1 (Core Web Vitals).
  expect(shifts).toBeLessThan(0.1);
});

test("360 px with 200% text (large phone font): no sideways scroll, product names not clipped (WCAG 1.4.4, A11Y-3)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of ["/", "/shop", "/meal-kits"]) {
    await page.goto(path);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await expect(page.getByRole("main").locator("[role=status][aria-live]")).toHaveCount(0);
    const result = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      clipped: [...document.querySelectorAll("article h2, article h3")]
        .filter((h) => h.scrollWidth > h.clientWidth + 1)
        .map((h) => h.textContent),
    }));
    expect(result.overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
    expect(result.clipped, `${path} clipped names`).toEqual([]);
  }
});

for (const width of [768, 1024, 1280]) {
  test(`${width}px with 200% text: prices and buttons are never cut off inside product cards (WCAG 1.4.4, integration review A11Y-1)`, async ({ page }) => {
    test.skip(test.info().project.use.isMobile === true, "Viewport sizes are set explicitly on the desktop project");
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/shop"]) {
      await page.goto(path);
      await expect(page.getByRole("main").getByRole("article").first()).toBeVisible();
      await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll("main article")].flatMap((card) => {
          const box = card.getBoundingClientRect();
          return [...card.querySelectorAll("span, p, button, a, h2, h3")]
            .filter((el) => {
              const b = el.getBoundingClientRect();
              return b.width > 0 && (b.right > box.right + 1 || b.left < box.left - 1);
            })
            .map((el) => `${card.querySelector("h2, h3")?.textContent}: ${el.textContent?.trim()}`);
        }),
      );
      expect(cut, `${path} at ${width}px`).toEqual([]);
    }
  });
}

test("404 page at 360 px with 200% text: the way home fits on screen (integration review A11Y-3)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/no-such-page");
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const box = (await page.getByRole("link", { name: "Go to the home page" }).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
});

/** The header is interactive once the live basket count is shown. */
async function headerReady(page: import("@playwright/test").Page) {
  await expect(page.getByRole("banner").locator('[aria-label^="Basket, "]')).toBeVisible({ timeout: 15_000 });
}

for (const width of [768, 1024, 1280]) {
  test(`${width}px with 200% text: the header's Account and Basket buttons are not covered; the Account panel stays on screen (integration review R-6, UI-1)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    test.skip(test.info().project.use.isMobile === true, "Viewport sizes are set explicitly on the desktop project");
    await page.goto("/shop");
    await headerReady(page);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const header = page.getByRole("banner");
    const account = header.getByRole("button", { name: "Account" });
    const basket = header.locator('[aria-label^="Basket"]').first();
    for (const [name, control] of [
      ["Account", account],
      ["Basket", basket],
    ] as const) {
      await control.scrollIntoViewIfNeeded();
      // What is actually under the middle of the button: the button itself, not the search box.
      const hit = await control.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return top !== null && (el === top || el.contains(top));
      });
      expect(hit, `${name} button is covered at ${width}px`).toBe(true);
    }
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(scroll, "no sideways scroll").toBeLessThanOrEqual(0);

    await account.click();
    const signIn = page.getByRole("link", { name: "Sign in" });
    await expect(signIn).toBeVisible();
    const panel = (await signIn.locator("xpath=ancestor::div[contains(@class,'shadow-card')][1]").boundingBox())!;
    expect(panel.x, "panel's left edge on screen").toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width, "panel's right edge on screen").toBeLessThanOrEqual(width + 0.5);
  });
}

test("360 px with 200% text: every delivery area in the sheet can be reached and chosen (integration review R-8, UI-3)", async ({ page }) => {
  test.skip(test.info().project.use.isMobile === true, "Viewport sizes are set explicitly on the desktop project");
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/shop");
  await headerReady(page);
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.getByRole("banner").getByRole("button", { name: /Delivery area|Choose your delivery area/ }).click();
  const sheet = page.getByRole("dialog", { name: "Where should we deliver?" });
  await expect(sheet).toBeVisible();
  const options = sheet.getByRole("listitem").getByRole("button");
  const last = options.last();
  const name = (await last.locator("span.font-semibold").first().textContent())!.trim();
  await last.scrollIntoViewIfNeeded();
  // The last area is really on screen and not under anything (the whole sheet scrolls as one).
  const reachable = await last.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 20));
    return r.height > 0 && r.top >= 0 && r.top < window.innerHeight && top !== null && (el === top || el.contains(top));
  });
  expect(reachable, `last area "${name}" reachable`).toBe(true);
  await last.click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("banner").getByRole("button", { name: new RegExp(name) })).toBeVisible();
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 5 (accounts and basket) end to end against the production build and
 * the stub backend (shared mock store: basket rules, allauth sign-in, one
 * session per browser cookie, Django's CSRF rule).
 *
 * Cloudflare's Turnstile script is answered by a stand-in here: tests must not
 * depend on an outside service. It renders a visible note and gives a token,
 * like the real widget with Cloudflare's "always passes" test key.
 */

const MOCK_SMS_CODE = "123456"; // src/mocks/fixtures/store.ts

/**
 * A fresh invented number per test: the stub's accounts outlive one test (both
 * browser projects share it). Time, worker and a counter keep it unique (QA-12).
 */
let phoneCounter = 0;
function freshPhone(): string {
  phoneCounter += 1;
  const n = ((Date.now() % 10_000) * 100 + test.info().workerIndex * 10 + phoneCounter) % 1_000_000;
  return `0712 ${String(n).padStart(6, "0").replace(/(\d{3})(\d{3})/, "$1 $2")}`;
}

/** `firstToken: "fail"` makes the first widget hand over a token the backend refuses. */
async function fakeTurnstile(page: Page, { firstToken = "e2e-token" }: { firstToken?: string } = {}) {
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `(() => { let n = 0; const widgets = {}; window.turnstile = {
        render(el, o) { n += 1; const id = "w" + n; const token = n === 1 ? ${JSON.stringify(firstToken)} : "e2e-token"; widgets[id] = el;
          setTimeout(() => { if (!widgets[id]) return; o.callback(token); const p = document.createElement("p"); p.textContent = "Security check passed (test)"; el.appendChild(p); }, 50); return id; },
        remove(id) { if (widgets[id]) widgets[id].replaceChildren(); delete widgets[id]; },
      }; })();`,
    }),
  );
}

/**
 * The page is interactive: the live basket control (loaded after hydration)
 * shows a count. It is a button, except on /basket where it stays a link.
 */
async function ready(page: Page) {
  await expect(page.getByRole("banner").locator('[aria-label^="Basket, "]')).toBeVisible();
}

async function basketButton(page: Page, count: number) {
  const name = `Basket, ${count} ${count === 1 ? "item" : "items"}`;
  await expect(page.getByRole("banner").getByRole("button", { name })).toBeVisible();
}

/** The exact quantity shown in an item's − n + control (review QA-11). */
function quantityOf(page: Page, name: string) {
  return page.getByRole("group", { name: `${name} in your basket` }).locator("span.tabular-nums");
}

async function signIn(page: Page, phone = "0712 000 111") {
  await fakeTurnstile(page);
  await ready(page);
  await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await page.getByLabel(/Mobile number/).fill(phone);
  await expect(page.getByText("Security check passed (test)")).toBeVisible();
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(MOCK_SMS_CODE);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Signing in ends with a full page load (review SEC-3): wait until that page is interactive.
  await page.waitForURL((url) => url.pathname !== "/sign-in");
  await ready(page);
}

async function signOut(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("[data-basket-notice]")).toContainText("You are signed out.");
}

test.describe("guest basket", () => {
  test("add from the shop and a kit, survives reload and a return visit", async ({ page, context }) => {
    await page.goto("/shop");
    await ready(page);
    await basketButton(page, 0);
    await page.getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).click();
    await expect(page.getByRole("group", { name: "Sukuma wiki bunch in your basket" })).toBeVisible();
    await basketButton(page, 1);
    await expect(page.locator("[data-basket-notice]")).toContainText("Added Sukuma wiki bunch. Your basket has 1 item.");

    await page.goto("/meal-kits");

    await ready(page);
    await page.getByRole("button", { name: /Add whole kit the .* kit to basket/ }).first().click();
    await basketButton(page, 2);

    await page.reload();
    await ready(page);
    await basketButton(page, 2);
    const again = await context.newPage(); // a return visit in the same browser
    await again.goto("/");
    await ready(again);
    await basketButton(again, 2);
    await expect(again.getByRole("group", { name: "Sukuma wiki bunch in your basket" })).toBeVisible();
  });

  test("slide-over basket: quantities, totals from the API, delivery area, checkout notice", async ({ page }) => {
    await page.goto("/shop");
    await ready(page);
    await page.getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).click();
    await basketButton(page, 1);
    await page.getByRole("banner").getByRole("button", { name: "Basket, 1 item" }).click();
    const panel = page.getByRole("dialog", { name: "Your basket" });
    await expect(panel.getByText("KES 30 each")).toBeVisible();
    await panel.getByRole("button", { name: "One more Sukuma wiki bunch" }).click();
    await expect(panel.getByText("Line total: KES 60")).toBeAttached();
    await expect(panel.getByRole("region", { name: "Basket summary" })).toContainText("Choose your delivery area");

    // Choosing an area sends it to the basket; the backend then gives fee and progress.
    await panel.getByRole("button", { name: /Choose your area/ }).click();
    await page.getByRole("dialog", { name: "Where should we deliver?" }).getByRole("button", { name: /Kilimani/ }).click();
    await expect(panel.getByRole("region", { name: "Basket summary" })).toContainText("Delivery to Kilimani");
    await expect(panel.getByText(/more for free delivery/)).toBeVisible();

    await panel.getByRole("button", { name: "Checkout" }).click();
    await expect(panel.getByText(/Checkout opens soon/)).toBeVisible();
    await expect(page).toHaveURL(/\/shop/); // no checkout route

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(page.getByRole("banner").getByRole("button", { name: "Basket, 2 items" })).toBeFocused();
  });

  test("if the live basket code cannot load, the page still works and Add still adds (ARC-1, QA-5)", async ({ page }) => {
    // Block the later chunk that holds the stepper.
    await page.route("**/_next/static/chunks/**", async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes("One fewer")) return route.abort(); // only the stepper's code has this
      return route.fulfill({ response, body });
    });
    await page.goto("/shop");
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/Something went wrong/);
    const add = page.getByRole("button", { name: "Add Sukuma wiki bunch to basket" });
    await expect(add).toBeVisible();
    await page.waitForTimeout(1000); // give the blocked chunk time to fail
    await add.click();
    await expect(page.locator("[data-basket-notice]")).toContainText("Added Sukuma wiki bunch.");
  });

  test("removing the last item from a card goes back to Add, with focus", async ({ page }) => {
    await page.goto("/shop");
    await ready(page);
    await page.getByRole("button", { name: "Add Tomatoes 1kg to basket" }).click();
    await page.getByRole("button", { name: "Remove Tomatoes 1kg from basket" }).click();
    await expect(page.getByRole("button", { name: "Add Tomatoes 1kg to basket" })).toBeFocused();
    await basketButton(page, 0);
  });
});

test.describe("sign-in and merging baskets (D-064)", () => {
  test("guest adds, signs in: back on the same page, basket combined; sign-out keeps the saved basket", async ({ page }) => {
    test.slow(); // two sign-ins and two sign-outs
    const phone = freshPhone();
    // 1. An account with a saved basket: sign in, add Tomatoes ×2, sign out.
    await page.goto("/shop");
    await ready(page);
    await signIn(page, phone);
    await expect(page).toHaveURL(/\/shop$/);
    await page.getByRole("button", { name: "Add Tomatoes 1kg to basket" }).click();
    await page.getByRole("button", { name: "One more Tomatoes 1kg" }).click();
    await basketButton(page, 2);
    await signOut(page);
    await basketButton(page, 0); // a new, empty guest basket

    // 2. As a guest: Tomatoes ×1 and Sukuma ×1.
    await page.getByRole("button", { name: "Add Tomatoes 1kg to basket" }).click();
    await basketButton(page, 1);
    await page.getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).click();
    await basketButton(page, 2);

    // 3. Sign in again from the basket page: back there, baskets combined (Tomatoes 2+1).
    await page.goto("/basket");
    await ready(page);
    await signIn(page, phone);
    await expect(page).toHaveURL(/\/basket$/);
    await expect(page.getByRole("region", { name: "Your basket" }).getByText(/We added \d+ items? from before you signed in/)).toBeVisible();
    await expect(quantityOf(page, "Tomatoes 1kg")).toHaveText(/^3\s*in basket$/);
    await expect(quantityOf(page, "Sukuma wiki bunch")).toHaveText(/^1\s*in basket$/);

    // 4. Change a quantity, sign out: the account keeps the basket, the guest starts empty.
    await page.getByRole("button", { name: "One fewer Tomatoes 1kg" }).click();
    await expect(quantityOf(page, "Tomatoes 1kg")).toHaveText(/^2\s*in basket$/);
    await signOut(page);
    await expect(page.getByRole("heading", { name: "Your basket is empty" })).toBeVisible();

    // 5. Signing in again brings the saved basket back, not doubled.
    await signIn(page, phone);
    await expect(quantityOf(page, "Tomatoes 1kg")).toHaveText(/^2\s*in basket$/);
  });

  test("wrong code and robot-check failure are explained; no open redirect", async ({ page }) => {
    await fakeTurnstile(page, { firstToken: "fail" }); // the backend refuses the first check (QA-10)
    await page.goto("/sign-in?next=/..//evil.example/");
    await page.getByLabel(/Mobile number/).fill(freshPhone());
    await expect(page.getByText("Security check passed (test)")).toBeVisible();
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByText("We couldn't confirm you're not a robot. Please complete the check again.")).toBeVisible();
    await expect(page.getByText("Security check passed (test)")).toBeVisible(); // a fresh widget
    await page.getByRole("button", { name: "Send code" }).click();
    await page.getByLabel("6-digit code").fill("000000");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That code isn't right. Check the SMS and try again.")).toBeVisible();
    await page.getByLabel("6-digit code").fill(MOCK_SMS_CODE);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/localhost:\d+\/$/);
  });
});

test.describe("sign-in page security", () => {
  test("only /sign-in allows Cloudflare Turnstile in its CSP", async ({ request }) => {
    const signIn = (await request.get("/sign-in")).headers()["content-security-policy"] ?? "";
    const home = (await request.get("/")).headers()["content-security-policy"] ?? "";
    expect(signIn).toContain("script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com");
    expect(signIn).toContain("frame-src https://challenges.cloudflare.com");
    expect(home).not.toContain("cloudflare");
    expect(home).toContain("frame-src 'none'");
  });

  test("the sign-in link loads the page fully, so its own CSP applies", async ({ page }) => {
    await fakeTurnstile(page);
    await page.goto("/");
    await ready(page);
    await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
    const [response] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/sign-in" && r.request().resourceType() === "document"), page.getByRole("link", { name: "Sign in" }).click()]);
    expect(response.headers()["content-security-policy"]).toContain("challenges.cloudflare.com");
    await expect(page.getByText("Security check passed (test)")).toBeVisible();
  });
});

test.describe("accessibility of the new screens (axe, WCAG 2.2 A/AA)", () => {
  async function axe(page: Page) {
    await page.evaluate(() => document.fonts.ready);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    return results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  }

  test("basket page with items and warnings-free lines, slide-over, sign-in steps", async ({ page }) => {
    await page.goto("/shop");
    await ready(page);
    await page.getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).click();
    await basketButton(page, 1);
    expect(await axe(page)).toEqual([]); // shop with a stepper on a card

    await page.goto("/basket");
    await expect(page.getByRole("list", { name: /Basket items/ })).toBeVisible();
    expect(await axe(page)).toEqual([]);

    await page.goto("/shop");

    await ready(page);
    await page.getByRole("banner").getByRole("button", { name: "Basket, 1 item" }).click();
    await expect(page.getByRole("dialog", { name: "Your basket" }).getByText("KES 30 each")).toBeVisible();
    expect(await axe(page)).toEqual([]);

    await fakeTurnstile(page);
    await page.goto("/sign-in");
    await expect(page.getByText("Security check passed (test)")).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByLabel(/Mobile number/).fill(freshPhone());
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByLabel("6-digit code")).toBeFocused();
    expect(await axe(page)).toEqual([]);
  });

  test("empty basket page", async ({ page }) => {
    await page.goto("/basket");
    await expect(page.getByRole("heading", { name: "Your basket is empty" })).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });
});

test.describe("responsive: basket and sign-in", () => {
  for (const width of [360, 768, 1280]) {
    for (const zoom of ["100%", "200%"]) {
      test(`${width}px, text ${zoom}: no sideways scroll on /basket and /sign-in`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/shop");
        await ready(page);
        await page.getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).click();
        await basketButton(page, 1); // the add has finished before leaving the page
        for (const path of ["/basket", "/sign-in"]) {
          await fakeTurnstile(page);
          await page.goto(path);
          if (zoom === "200%") await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
          await page.evaluate(() => document.fonts.ready);
          const { overflow, wide } = await page.evaluate(() => {
            const limit = document.documentElement.clientWidth;
            const wide = [...document.querySelectorAll("body *")]
              .filter((el) => el.getBoundingClientRect().right > limit + 1)
              .slice(0, 5)
              .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} "${(el.textContent ?? "").trim().slice(0, 30)}"`);
            return { overflow: document.documentElement.scrollWidth - limit, wide };
          });
          expect(overflow, `${path}: ${wide.join(" | ")}`).toBeLessThanOrEqual(0);
        }
        // The basket's lines and Checkout are there and not cut off.
        await page.goto("/basket");
        if (zoom === "200%") await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        const checkout = page.getByRole("button", { name: "Checkout" });
        await checkout.scrollIntoViewIfNeeded();
        const box = (await checkout.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      });
    }
  }
});

test.describe("Account menu on phones (review A11Y-1)", () => {
  for (const [width, zoom] of [[320, "100%"], [360, "100%"], [360, "200%"]] as const) {
    test(`${width}px, text ${zoom}: the panel stays on screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/shop");
      await ready(page);
      if (zoom === "200%") await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
      const signIn = page.getByRole("link", { name: "Sign in" });
      await expect(signIn).toBeVisible();
      const panel = (await signIn.locator("xpath=ancestor::div[contains(@class,'shadow-card')][1]").boundingBox())!;
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    });
  }
});


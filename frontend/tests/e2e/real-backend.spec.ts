import { expect, test } from "@playwright/test";

/**
 * Behind the real TLS edge the browser's Origin is the shop's address
 * (https://www.sokofresh.example in Real-stack CI), and production Django only
 * accepts writes from the origins it trusts (DJANGO_CSRF_TRUSTED_ORIGINS). In
 * CI the browser really runs on http://localhost:3100, so with E2E_SITE_ORIGIN
 * set, the Origin of the page's own writes is presented as that address, like
 * the edge simulation's X-Forwarded-Proto (playwright.config.ts). Chrome does
 * not let a passed-through request change its Origin, so Playwright sends these
 * writes itself (route.fetch, same cookies) and hands the answer to the page.
 */
const siteOrigin = process.env.E2E_SITE_ORIGIN;
test.beforeEach(async ({ page, baseURL }) => {
  if (!siteOrigin || !baseURL) return;
  const own = new URL(baseURL).origin;
  await page.route(
    (url) => url.origin === own && /^\/(api\/v1|_allauth)\//.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.continue();
      await route.fulfill({ response: await route.fetch({ headers: { ...request.headers(), origin: siteOrigin } }) });
    },
  );
});

/**
 * Runs only with a real Django backend (E2E_BACKEND_ORIGIN, see
 * playwright.config.ts) seeded with `seed_demo_catalogue --with-store-settings`.
 * It checks the storefront against the actual API rather than fixtures, so it
 * asserts behaviour, not exact product names or prices.
 */

test("home page shows the real catalogue, kits, zones and the demo-data notice", async ({ page }) => {
  await page.goto("/");
  const products = page.getByRole("list", { name: "Featured products" }).getByRole("article");
  await expect(products.first()).toBeVisible();
  expect(await products.count()).toBeGreaterThan(0);
  await expect(page.getByRole("list", { name: "Meal kits" }).getByRole("article").first()).toBeVisible();
  // Seeded records are demo records (F-15).
  await expect(page.locator("[data-demo-banner]")).toBeVisible();
  await expect(page.getByRole("list", { name: "Store announcements" })).toContainText(/Free delivery from KES/);
  // Every price shown is a whole KES amount (and there are prices to check).
  const prices = await page.getByRole("list", { name: "Featured products" }).locator("text=/^KES\\s\\d/").allTextContents();
  expect(prices.length).toBe(await products.count());
  for (const text of prices) expect(text.replace(/\u00a0/g, " ")).toMatch(/^KES \d{1,3}(,\d{3})*$/);
});

test("the shop shows each product at exactly the price and stock the API gives (integration review QA-3)", async ({ page, request }) => {
  const api = await request.get("/api/v1/products?ordering=price&page_size=24");
  expect(api.ok()).toBe(true);
  const body = (await api.json()) as {
    results: { name_en: string; price_kes: number; stock: { status: string; quantity_left: number | null } }[];
  };
  expect(body.results.length).toBeGreaterThan(0);
  await page.goto("/shop?ordering=price");
  const list = page.getByRole("list", { name: "Products" });
  await expect(list.getByRole("article").first()).toBeVisible();
  expect(await list.getByRole("article").count()).toBe(body.results.length);
  for (const product of body.results) {
    const card = list.getByRole("article", { name: product.name_en, exact: true });
    const text = (await card.innerText()).replace(/\u00a0/g, " ");
    expect(text, product.name_en).toContain(`KES ${product.price_kes.toLocaleString("en-US")}`);
    if (product.stock.status === "out_of_stock") expect(text, product.name_en).toContain("Sold out");
    if (product.stock.status === "low" && product.stock.quantity_left) expect(text).toContain(`Only ${product.stock.quantity_left} left`);
  }
});

test("typo-tolerant Swahili/English search through the real API (F-17)", async ({ page }) => {
  await page.goto("/shop?q=sukma");
  await expect(page.getByRole("list", { name: "Search results for sukma" })).toContainText(/Sukuma/i);
  await page.goto("/shop?q=nyanya");
  await expect(page.getByRole("list", { name: "Search results for nyanya" })).toContainText(/Tomato/i);
});

test("category filter and sort through the real API", async ({ page }) => {
  await page.goto("/shop?category=matunda&ordering=price");
  await expect(page.getByRole("list", { name: "Products" }).getByRole("article").first()).toBeVisible();
  const prices = (await page.getByRole("list", { name: "Products" }).locator("text=/^KES\\s\\d/").allTextContents()).map((t) =>
    Number(t.replace(/[^\d]/g, "")),
  );
  expect(prices.length).toBeGreaterThan(0);
  expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  await expect(page.getByRole("link", { name: /^Matunda/ })).toHaveAttribute("aria-current", "page");
});

test("suggestions call the real API through the same-origin rewrite", async ({ page }) => {
  await page.goto("/shop");
  const box = page.getByRole("combobox", { name: "Search products" });
  await box.click();
  await box.pressSequentially("sukuma");
  await expect(page.getByRole("listbox", { name: "Search suggestions" }).getByRole("option").first()).toBeVisible();
});

test("delivery zones come from the real API, with fast and slot wording", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("group", { name: "Where should we deliver?" }).getByRole("button").first().click();
  const dialog = page.getByRole("dialog", { name: "Where should we deliver?" });
  await expect(dialog.getByRole("button").filter({ hasText: /Usually arrives \d+–\d+ minutes/ }).first()).toBeVisible();
  await expect(dialog.getByRole("button").filter({ hasText: "Delivered in time slots" }).first()).toBeVisible();
});

test("a page past the end of the real catalogue is handled", async ({ page }) => {
  await page.goto("/shop?page=999");
  await expect(page.getByRole("heading", { name: "That page doesn’t exist" })).toBeVisible();
});

// ----- Phase 5: the server basket and sign-in against the real Django -----

/** Waits until the live basket button (loaded after hydration) shows a count. */
async function basketCount(page: import("@playwright/test").Page): Promise<number> {
  const button = page.getByRole("banner").getByRole("button", { name: /^Basket, \d+ items?$/ });
  await expect(button).toBeVisible();
  return Number(/(\d+)/.exec((await button.getAttribute("aria-label")) ?? "")?.[1]);
}

test("guest basket on the real API: add, reload, fee from the chosen area, totals as the API sends them", async ({ page, request }) => {
  await page.goto("/shop?ordering=price");
  expect(await basketCount(page)).toBe(0);
  const add = page.getByRole("list", { name: "Products" }).getByRole("button", { name: /^Add .* to basket$/ }).first();
  const label = (await add.getAttribute("aria-label"))!;
  const name = label.replace(/^Add /, "").replace(/ to basket$/, "");
  await add.click();
  await expect(page.getByRole("group", { name: `${name} in your basket` })).toBeVisible();
  expect(await basketCount(page)).toBe(1);

  await page.reload();
  expect(await basketCount(page)).toBe(1);

  // The page's own cookies show the basket API's view; the page must show exactly that.
  const cookies = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  await page.goto("/basket");
  await page.getByRole("button", { name: /Choose your area|change delivery area/ }).first().click();
  await page.getByRole("dialog", { name: "Where should we deliver?" }).getByRole("button").filter({ hasText: /KES|Free/ }).first().click();
  const summary = page.getByRole("region", { name: "Basket summary" });
  await expect(summary).toContainText("Delivery to");
  const basket = (await (await request.get("/api/v1/basket", { headers: { Cookie: cookies } })).json()) as {
    subtotal_kes: number;
    total_kes: number | null;
    zone: { name: string } | null;
  };
  expect(basket.zone).not.toBeNull();
  const kes = (n: number) => `KES ${n.toLocaleString("en-US")}`;
  await expect(summary).toContainText(`Subtotal${kes(basket.subtotal_kes)}`.replace(" ", " ").replace("SubtotalKES ", "SubtotalKES "));
  const text = (await summary.innerText()).replace(/ /g, " ");
  expect(text).toContain(kes(basket.subtotal_kes));
  expect(text).toContain(kes(basket.total_kes!));
  expect(text).toContain(`Delivery to ${basket.zone!.name}`);

  await page.getByRole("button", { name: "Checkout" }).click();
  await expect(page.getByText(/Checkout opens soon/)).toBeVisible();
});

/**
 * Sign-in needs the SMS code. Under production settings CI has no SMS provider
 * (the API answers "sms_unavailable"), so this runs only when E2E_SMS_LOG
 * points at the log of a development Django using ConsoleSmsBackend (local
 * checks). A CI-readable simulated SMS backend is requested from the backend
 * (CONTRACTS.md FB-6). The code is read from the log and never printed.
 */
test("sign-in with the real API: guest basket combined into the account basket", async ({ page }) => {
  const smsLog = process.env.E2E_SMS_LOG;
  test.skip(!smsLog, "needs E2E_SMS_LOG (development Django with ConsoleSmsBackend)");
  const { readFileSync } = await import("node:fs");
  const phone = `0712 ${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0").replace(/(\d{3})(\d{3})/, "$1 $2")}`;
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = { render(el, o) { setTimeout(() => o.callback("XXXX.DUMMY.TOKEN.XXXX"), 50); return "w"; }, remove() {} };`,
    }),
  );
  await page.goto("/shop?ordering=price");
  await basketCount(page);
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: /^Add .* to basket$/ }).first().click();
  await expect.poll(() => basketCount(page)).toBe(1);

  await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await page.getByRole("link", { name: "Sign in" }).click();
  const before = readFileSync(smsLog!, "utf8").length;
  await page.getByLabel(/Mobile number/).fill(phone);
  await page.waitForTimeout(200); // the stand-in widget's token
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  let code: string | null = null;
  await expect.poll(() => (code = /code is (\d{6})/.exec(readFileSync(smsLog!, "utf8").slice(before))?.[1] ?? null)).not.toBeNull();
  await page.getByLabel("6-digit code").fill(code!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/shop\?ordering=price$/);
  expect(await basketCount(page)).toBe(1); // the guest's item is now in the account's basket

  await page.getByRole("banner").getByRole("button", { name: "Account" }).click();
  await expect(page.getByText(/Signed in as \+2547\*+\d{3}/)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => basketCount(page)).toBe(0); // a new guest basket; the account keeps its own
});

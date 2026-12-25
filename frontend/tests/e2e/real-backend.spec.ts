import { readFileSync } from "node:fs";
import { join } from "node:path";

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
async function presentSiteOrigin(
  page: import("@playwright/test").Page,
  baseURL: string | undefined,
) {
  if (!siteOrigin || !baseURL) return;
  const own = new URL(baseURL).origin;
  await page.route(
    (url) => url.origin === own && /^\/(api\/v1|_allauth)\//.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.continue();
      await route.fulfill({
        response: await route.fetch({
          headers: { ...request.headers(), origin: siteOrigin },
        }),
      });
    },
  );
}
test.beforeEach(async ({ page, baseURL }) => presentSiteOrigin(page, baseURL));

/**
 * Runs only with a real Django backend (E2E_BACKEND_ORIGIN, see
 * playwright.config.ts) seeded with `seed_demo_catalogue --with-store-settings`.
 * It checks the storefront against the actual API rather than fixtures, so it
 * asserts behaviour, not exact product names or prices.
 */

test("home page shows the real catalogue, kits, zones and the demo-data notice", async ({
  page,
}) => {
  await page.goto("/");
  const products = page
    .getByRole("list", { name: "Featured products" })
    .getByRole("article");
  await expect(products.first()).toBeVisible();
  expect(await products.count()).toBeGreaterThan(0);
  await expect(
    page.getByRole("list", { name: "Meal kits" }).getByRole("article").first(),
  ).toBeVisible();
  // Seeded records are demo records (F-15).
  await expect(page.locator("[data-demo-banner]")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Store announcements" }),
  ).toContainText(/Free delivery from KES/);
  // Every price shown is a whole KES amount (and there are prices to check).
  const prices = await page
    .getByRole("list", { name: "Featured products" })
    .locator("text=/^KES\\s\\d/")
    .allTextContents();
  expect(prices.length).toBe(await products.count());
  for (const text of prices)
    expect(text.replace(/\u00a0/g, " ")).toMatch(/^KES \d{1,3}(,\d{3})*$/);
});

test("the shop shows each product at exactly the price and stock the API gives (integration review QA-3)", async ({
  page,
  request,
}) => {
  const api = await request.get("/api/v1/products?ordering=price&page_size=24");
  expect(api.ok()).toBe(true);
  const body = (await api.json()) as {
    results: {
      name_en: string;
      price_kes: number;
      stock: { status: string; quantity_left: number | null };
    }[];
  };
  expect(body.results.length).toBeGreaterThan(0);
  await page.goto("/shop?ordering=price");
  const list = page.getByRole("list", { name: "Products" });
  await expect(list.getByRole("article").first()).toBeVisible();
  expect(await list.getByRole("article").count()).toBe(body.results.length);
  for (const product of body.results) {
    const card = list.getByRole("article", {
      name: product.name_en,
      exact: true,
    });
    const text = (await card.innerText()).replace(/\u00a0/g, " ");
    expect(text, product.name_en).toContain(
      `KES ${product.price_kes.toLocaleString("en-US")}`,
    );
    if (product.stock.status === "out_of_stock")
      expect(text, product.name_en).toContain("Sold out");
    if (product.stock.status === "low" && product.stock.quantity_left)
      expect(text).toContain(`Only ${product.stock.quantity_left} left`);
  }
});

test("typo-tolerant Swahili/English search through the real API (F-17)", async ({
  page,
}) => {
  await page.goto("/shop?q=sukma");
  await expect(
    page.getByRole("list", { name: "Search results for sukma" }),
  ).toContainText(/Sukuma/i);
  await page.goto("/shop?q=nyanya");
  await expect(
    page.getByRole("list", { name: "Search results for nyanya" }),
  ).toContainText(/Tomato/i);
});

test("category filter and sort through the real API", async ({ page }) => {
  await page.goto("/shop?category=matunda&ordering=price");
  await expect(
    page.getByRole("list", { name: "Products" }).getByRole("article").first(),
  ).toBeVisible();
  const prices = (
    await page
      .getByRole("list", { name: "Products" })
      .locator("text=/^KES\\s\\d/")
      .allTextContents()
  ).map((t) => Number(t.replace(/[^\d]/g, "")));
  expect(prices.length).toBeGreaterThan(0);
  expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  await expect(page.getByRole("link", { name: /^Matunda/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("suggestions call the real API through the same-origin rewrite", async ({
  page,
}) => {
  await page.goto("/shop");
  const box = page.getByRole("combobox", { name: "Search products" });
  await box.click();
  await box.pressSequentially("sukuma");
  await expect(
    page
      .getByRole("listbox", { name: "Search suggestions" })
      .getByRole("option")
      .first(),
  ).toBeVisible();
});

test("delivery zones come from the real API, with fast and slot wording", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("group", { name: "Where should we deliver?" })
    .getByRole("button")
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Where should we deliver?" });
  await expect(
    dialog
      .getByRole("button")
      .filter({ hasText: /Usually arrives \d+–\d+ minutes/ })
      .first(),
  ).toBeVisible();
  await expect(
    dialog
      .getByRole("button")
      .filter({ hasText: "Delivered in time slots" })
      .first(),
  ).toBeVisible();
});

test("a page past the end of the real catalogue is handled", async ({
  page,
}) => {
  await page.goto("/shop?page=999");
  await expect(
    page.getByRole("heading", { name: "That page doesn’t exist" }),
  ).toBeVisible();
});

// ----- Phase 5: the server basket and sign-in against the real Django -----

/** Waits until the live basket button (loaded after hydration) shows a count. */
async function basketCount(
  page: import("@playwright/test").Page,
): Promise<number> {
  const button = page
    .getByRole("banner")
    .getByRole("button", { name: /^Basket, \d+ items?$/ });
  await expect(button).toBeVisible();
  return Number(
    /(\d+)/.exec((await button.getAttribute("aria-label")) ?? "")?.[1],
  );
}

test("guest basket on the real API: add, reload, fee from the chosen area, totals as the API sends them", async ({
  page,
  request,
}) => {
  await page.goto("/shop?ordering=price");
  expect(await basketCount(page)).toBe(0);
  const add = page
    .getByRole("list", { name: "Products" })
    .getByRole("button", { name: /^Add .* to basket$/ })
    .first();
  const label = (await add.getAttribute("aria-label"))!;
  const name = label.replace(/^Add /, "").replace(/ to basket$/, "");
  await add.click();
  await expect(
    page.getByRole("group", { name: `${name} in your basket` }),
  ).toBeVisible();
  expect(await basketCount(page)).toBe(1);

  await page.reload();
  expect(await basketCount(page)).toBe(1);

  // The page's own cookies show the basket API's view; the page must show exactly that.
  const cookies = (await page.context().cookies())
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  await page.goto("/basket");
  await page
    .getByRole("button", { name: /Choose your area|change delivery area/ })
    .first()
    .click();
  await page
    .getByRole("dialog", { name: "Where should we deliver?" })
    .getByRole("button")
    .filter({ hasText: /KES|Free/ })
    .first()
    .click();
  const summary = page.getByRole("region", { name: "Basket summary" });
  await expect(summary).toContainText("Delivery to");
  const basket = (await (
    await request.get("/api/v1/basket", { headers: { Cookie: cookies } })
  ).json()) as {
    subtotal_kes: number;
    total_kes: number | null;
    zone: { name: string } | null;
  };
  expect(basket.zone).not.toBeNull();
  const kes = (n: number) => `KES ${n.toLocaleString("en-US")}`;
  await expect(summary).toContainText(
    `Subtotal${kes(basket.subtotal_kes)}`
      .replace(" ", " ")
      .replace("SubtotalKES ", "SubtotalKES "),
  );
  const text = (await summary.innerText()).replace(/ /g, " ");
  expect(text).toContain(kes(basket.subtotal_kes));
  expect(text).toContain(kes(basket.total_kes!));
  expect(text).toContain(`Delivery to ${basket.zone!.name}`);

  await expect(page.getByRole("region", { name: "Your basket" }).getByRole("link", { name: "Checkout" })).toHaveAttribute("href", "/checkout");
});

/**
 * Sign-in against the real API (Stage A FE-1, KI-032). In Real-stack CI the
 * backend runs with production settings and the CI-only simulated SMS backend
 * (BE-1), which appends "<masked number> <message>" lines to a private file in
 * the job's temp folder; E2E_SMS_LOG points at it. Locally it can also be the
 * log of a development Django using ConsoleSmsBackend. The code is read from the
 * file and never printed. Without E2E_SMS_LOG (a plain local run) it is skipped.
 */
/** Answers like Cloudflare's always-pass test widget, and says so on the page once it has. */
const TURNSTILE_STAND_IN = `window.turnstile = { render(el, o) { setTimeout(() => { o.callback("XXXX.DUMMY.TOKEN.XXXX"); el.textContent = "Security check passed (test)"; }, 50); return "w"; }, remove(id) {} };`;

function readSms(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return ""; // nothing sent yet
  }
}

/**
 * The simulated SMS file. In CI the real-backend run must sign in: a missing
 * E2E_SMS_LOG there is a broken setup, so the test fails instead of skipping
 * silently (integration review R-9). A plain local run skips.
 */
function smsLogOrSkip(): string {
  const smsLog = process.env.E2E_SMS_LOG;
  if (!smsLog && process.env.CI) {
    throw new Error(
      "E2E_SMS_LOG is not set: Real-stack CI must sign in through the real API (R-9). Check the backend start step in real-stack-ci.yml.",
    );
  }
  test.skip(
    !smsLog,
    "needs E2E_SMS_LOG (Real-stack CI's simulated SMS file, or a development Django's SMS log)",
  );
  return smsLog!;
}

/**
 * Waits for this number's code among the lines written after `before`. Only the
 * masked number at the start of a line is compared (re-review SAF-1), never the
 * message, so another test's code can't be picked up.
 */
async function codeFor(
  smsLog: string,
  before: number,
  phone: string,
): Promise<string> {
  const lastDigits = phone.replace(/\D/g, "").slice(-3);
  let code: string | null = null;
  await expect
    .poll(() => {
      for (const line of readSms(smsLog).slice(before).split("\n")) {
        const [number = "", ...message] = line.split(" ");
        const found = /code is (\d{6})/.exec(message.join(" "));
        if (number.endsWith(lastDigits) && found) code = found[1]!;
      }
      return code;
    })
    .not.toBeNull();
  return code!;
}

async function signInWithRealCode(
  page: import("@playwright/test").Page,
  phone: string,
  smsLog: string,
) {
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Account" })
    .click();
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByLabel(/Mobile number/)).toBeVisible();
  const before = readSms(smsLog).length;
  await page.getByLabel(/Mobile number/).fill(phone);
  await expect(page.getByText("Security check passed (test)")).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await page
    .getByLabel("6-digit code")
    .fill(await codeFor(smsLog, before, phone));
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function signOut(page: import("@playwright/test").Page) {
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Account" })
    .click();
  await page.getByRole("button", { name: "Sign out" }).click();
  // The panel closes once the new guest basket is read, so wait for the lasting
  // result, then reopen the menu: it now offers Sign in. (Asserting the link
  // while the panel was still open raced with it closing.)
  await expect(page.locator("[data-basket-notice]")).toContainText(
    /You are signed out\./,
    { timeout: 10_000 },
  );
  const account = page
    .getByRole("banner")
    .getByRole("button", { name: "Account" });
  await expect(account).toHaveAttribute("aria-expanded", "false");
  await account.click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(account).toHaveAttribute("aria-expanded", "false");
}

test.describe.serial("sign-in against the real API (one at a time)", () => {
  test("sign-in with the real API: guest basket combined; sign-out keeps it; signing in again does not double it (FE-1)", async ({
    page,
  }) => {
    const smsLog = smsLogOrSkip();
    test.slow(); // three sign-ins
    const digits = String(Math.floor(Math.random() * 1_000_000)).padStart(
      6,
      "0",
    );
    const phone = `0712 ${digits.slice(0, 3)} ${digits.slice(3)}`;
    await page.route(
      "https://challenges.cloudflare.com/turnstile/v0/api.js*",
      (route) =>
        route.fulfill({
          contentType: "text/javascript",
          // Cloudflare's public test keys accept any token (CI only).
          body: TURNSTILE_STAND_IN,
        }),
    );

    // 1. A guest adds an item, then signs in: the item is combined into the account's basket.
    await page.goto("/shop?ordering=price");
    await basketCount(page);
    const firstAdd = page
      .getByRole("list", { name: "Products" })
      .getByRole("button", { name: /^Add .* to basket$/ })
      .first();
    const itemName = (await firstAdd.getAttribute("aria-label"))!.replace(
      /^Add (.*) to basket$/,
      "$1",
    );
    await firstAdd.click();
    await expect.poll(() => basketCount(page)).toBe(1);
    await signInWithRealCode(page, phone, smsLog!);
    await expect(page).toHaveURL(/\/shop\?ordering=price$/);
    await expect.poll(() => basketCount(page)).toBe(1);
    // The one-time "combined" result is said after sign-in.
    await expect(page.locator("[data-basket-notice]")).toContainText(
      /You are signed in\. We added 1 different item from before you signed in/,
    );
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Account" })
      .click();
    await expect(page.getByText(/Signed in as \+2547\*+\d{3}/)).toBeVisible();
    await page.keyboard.press("Escape");

    // 2. Sign-out: the browser gets a new, empty guest basket; the account keeps its own.
    await signOut(page);
    await expect.poll(() => basketCount(page)).toBe(0);

    // 3. Signing in again with nothing new: still exactly one item (no doubling).
    await signInWithRealCode(page, phone, smsLog!);
    await expect(page).toHaveURL(/\/shop\?ordering=price$/);
    await expect.poll(() => basketCount(page)).toBe(1);
    await signOut(page);
    await expect.poll(() => basketCount(page)).toBe(0);

    // 4. The same item added as a guest is combined into the same line (quantity 2, one line).
    await page
      .getByRole("list", { name: "Products" })
      .getByRole("button", { name: `Add ${itemName} to basket` })
      .click();
    await expect.poll(() => basketCount(page)).toBe(1);
    await signInWithRealCode(page, phone, smsLog!);
    await expect(page).toHaveURL(/\/shop\?ordering=price$/);
    await expect.poll(() => basketCount(page)).toBe(2);
    await page.goto("/basket");
    await expect(
      page.getByRole("group", { name: `${itemName} in your basket` }),
    ).toContainText("2");
    await expect(
      page.getByRole("group", { name: /in your basket$/ }),
    ).toHaveCount(1);
  });

  test("a basket change in another tab waits while a sign-in is confirmed: the item is kept and the customer stays signed in (FE-2)", async ({
    page,
    context,
    baseURL,
  }) => {
    const smsLog = smsLogOrSkip();
    test.slow();
    const digits = String(Math.floor(Math.random() * 1_000_000)).padStart(
      6,
      "0",
    );
    const phone = `0712 ${digits.slice(0, 3)} ${digits.slice(3)}`;
    await context.route(
      "https://challenges.cloudflare.com/turnstile/v0/api.js*",
      (route) =>
        route.fulfill({
          contentType: "text/javascript",
          body: TURNSTILE_STAND_IN,
        }),
    );
    const events: string[] = [];
    // Tab A: the code confirmation takes 2.5 s, as on a slow connection.
    await page.route(
      "**/_allauth/browser/v1/auth/code/confirm",
      async (route) => {
        events.push("confirm sent");
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const request = route.request();
        const response = await route.fetch({
          headers: {
            ...request.headers(),
            ...(siteOrigin ? { origin: siteOrigin } : {}),
          },
        });
        events.push("confirm answered");
        await route.fulfill({ response });
      },
    );
    // Tab B: a second tab of the same browser on the shop.
    const other = await context.newPage();
    await presentSiteOrigin(other, baseURL);
    other.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.url().includes("/api/v1/basket/lines")
      )
        events.push("tab B add sent");
    });
    await other.goto("/shop?ordering=price");
    await basketCount(other);

    await page.bringToFront();
    await page.goto("/shop?ordering=price");
    await basketCount(page);
    // Start signing in on tab A, up to the code.
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Account" })
      .click();
    await page.getByRole("link", { name: "Sign in" }).click();
    const before = readSms(smsLog!).length;
    await page.getByLabel(/Mobile number/).fill(phone);
    await expect(page.getByText("Security check passed (test)")).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByLabel("6-digit code")).toBeVisible();
    await page
      .getByLabel("6-digit code")
      .fill(await codeFor(smsLog!, before, phone));
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => events.includes("confirm sent")).toBe(true);

    // Meanwhile, tab B adds an item.
    await other.bringToFront();
    const add = other
      .getByRole("list", { name: "Products" })
      .getByRole("button", { name: /^Add .* to basket$/ })
      .first();
    const itemName = (await add.getAttribute("aria-label"))!.replace(
      /^Add (.*) to basket$/,
      "$1",
    );
    await add.click();

    // Tab A finishes signing in; tab B's add was sent only after the confirmation answered.
    await page.bringToFront();
    await expect(page).toHaveURL(/\/shop\?ordering=price$/, {
      timeout: 20_000,
    });
    await expect
      .poll(() => events.includes("tab B add sent"), { timeout: 25_000 })
      .toBe(true);
    expect(events.indexOf("tab B add sent")).toBeGreaterThan(
      events.indexOf("confirm answered"),
    );

    // The customer is still signed in, and the item is in the account's basket.
    await page.goto("/basket");
    await expect(
      page.getByRole("group", { name: `${itemName} in your basket` }),
    ).toBeVisible();
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Account" })
      .click();
    await expect(page.getByText(/Signed in as \+2547\*+\d{3}/)).toBeVisible();
  });
});

/**
 * Phase 6 (WS-4): a whole order against the real API under production
 * settings, with the backend's FakeGeoService (no Google calls) and the
 * stand-in Google Maps script in the browser. Needs the checkout endpoints
 * (contract v0.4.0, WS-3): against a backend without them it is skipped with
 * that reason, never passed.
 */
const FAKE_GOOGLE_MAPS = readFileSync(join(__dirname, "support", "fake-google-maps.js"), "utf8");

/** From an empty browser to the review step, as a new customer with a new pinned address. */
async function reviewAsNewCustomer(page: import("@playwright/test").Page, smsLog: string) {
  const digits = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
  const phone = `0712 ${digits.slice(0, 3)} ${digits.slice(3)}`;
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) => route.fulfill({ contentType: "text/javascript", body: TURNSTILE_STAND_IN }));
  await page.route("https://maps.googleapis.com/maps/api/js?*", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_GOOGLE_MAPS }));

  await page.goto("/shop?ordering=price");
  await basketCount(page);
  await page.getByRole("list", { name: "Products" }).getByRole("button", { name: /^Add .* to basket$/ }).first().click();
  await expect.poll(() => basketCount(page)).toBe(1);
  await signInWithRealCode(page, phone, smsLog);
  await expect(page).toHaveURL(/\/shop\?ordering=price$/);

  await page.goto("/checkout");
  const form = page.getByRole("form", { name: "New delivery address" });
  await form.getByLabel("Delivery area").selectOption("kilimani");
  await form.getByRole("button", { name: "Set the pin on the map" }).click(); // the map opens on a tap (D-102)
  await form.getByRole("combobox", { name: "Search for your address" }).fill("green court");
  await form.getByRole("option", { name: /Green Court/ }).click();
  await form.getByRole("checkbox", { name: "The pin is where the rider should come." }).check();
  await form.getByRole("button", { name: "Save address" }).click();

  await expect(page.getByRole("heading", { level: 2, name: /Delivery time/ })).toBeFocused();
  await expect(page.getByText("Fast delivery to Kilimani")).toBeVisible();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("radio", { name: /Pay on delivery/ }).check();
  await page.getByRole("button", { name: "Review your order" }).click();
}

test("checkout against the real API: new address with a pin, fast delivery, pay on delivery, order in the list (WS-4)", async ({ page, request, baseURL }) => {
  const smsLog = smsLogOrSkip();
  const probe = await request.get(`${baseURL}/api/v1/orders`);
  // A backend without the route answers 404; with it, a signed-out read is 401.
  test.skip(probe.status() === 404, "the backend has no checkout endpoints yet (contract v0.4.0, WS-3)");
  test.slow();
  await reviewAsNewCustomer(page, smsLog);
  await page.getByRole("button", { name: "Place order" }).click();

  await page.waitForURL(/\/orders\/SF-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}\?placed=1$/);
  const reference = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByRole("heading", { level: 1, name: "Thank you! Your order is placed" })).toBeVisible();
  await expect(page.getByText("Confirmed").first()).toBeVisible();
  await page.goto("/orders");
  await expect(page.getByRole("link", { name: new RegExp(`Order ${reference}`) })).toBeVisible();
  await expect.poll(() => basketCount(page)).toBe(0);
});

test("an answer lost after the order was placed: the page says so, survives a reconnect, and pressing again opens that one order (Phase 6 integration review)", async ({ page, context }) => {
  const smsLog = smsLogOrSkip();
  test.slow();
  await reviewAsNewCustomer(page, smsLog);
  let sent = 0;
  // Every request reaches Django; the browser never gets the answer.
  await page.route("**/api/v1/orders", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent += 1;
    await route.fetch({ headers: { ...route.request().headers(), origin: siteOrigin ?? new URL(page.url()).origin } });
    await route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByText("We couldn’t confirm your order")).toBeVisible({ timeout: 20_000 });
  expect(sent).toBe(3); // the first send and two automatic retries, all with one key
  // The connection drops and returns. The basket on the page is older than 30 s
  // (basket-query.ts), so it is read again, and the order has emptied it.
  await page.waitForTimeout(31_000);
  await context.setOffline(true);
  const basketRead = page.waitForResponse((r) => r.url().endsWith("/api/v1/basket") && r.ok());
  await context.setOffline(false);
  expect(((await (await basketRead).json()) as { lines: unknown[] }).lines).toHaveLength(0);
  await expect(page.getByText("We couldn’t confirm your order")).toBeVisible();
  await expect(page.getByText("Your basket is empty")).toHaveCount(0);

  await page.unroute("**/api/v1/orders");
  await page.getByRole("button", { name: "Place order" }).click();
  await page.waitForURL(/\/orders\/SF-.*placed=1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Thank you! Your order is placed" })).toBeVisible();
  await page.goto("/orders");
  await expect(page.getByRole("link", { name: /^Order SF-/ })).toHaveCount(1);
});

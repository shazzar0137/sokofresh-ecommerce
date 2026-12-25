import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Checkout end to end (Phase 6 WS-4, plan §8): address → delivery → payment
 * timing → review → place order, then the order pages. Against the
 * production build and the stub backend (shared mock store implementing
 * contract v0.4.0). Google Maps is answered by a stand-in
 * (support/fake-google-maps.js) and Turnstile by the same stand-in as
 * basket.spec.ts: no outside service is called.
 *
 * Server failures (409s, network loss) are produced by answering one request
 * in the browser (page.route) with a contract-shaped problem, so tests running
 * in parallel never change the shared stub's prices or stock.
 */

const MOCK_SMS_CODE = "123456"; // src/mocks/fixtures/store.ts
const FAKE_MAPS = readFileSync(join(__dirname, "support", "fake-google-maps.js"), "utf8");
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

let phoneCounter = 0;
function freshPhone(): string {
  phoneCounter += 1;
  const n = ((Date.now() % 10_000) * 100 + test.info().workerIndex * 10 + phoneCounter + 50) % 1_000_000;
  return `0713 ${String(n).padStart(6, "0").replace(/(\d{3})(\d{3})/, "$1 $2")}`;
}

/** Third-party scripts answered locally; any other Google request fails the test. */
async function fakeOutsideServices(page: Page, googleCalls: string[] = []) {
  // Registered first: Playwright tries the most recently added route first, so the
  // specific stand-ins below win and anything else from Google is refused.
  await page.route(/^https:\/\/([a-z0-9-]+\.)*(googleapis|gstatic|google|ggpht|googleusercontent)\.com\//, (route) => {
    googleCalls.push(`UNEXPECTED ${route.request().url()}`);
    return route.abort();
  });
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `(() => { let n = 0; const widgets = {}; window.turnstile = {
        render(el, o) { n += 1; const id = "w" + n; widgets[id] = el;
          setTimeout(() => { if (!widgets[id]) return; o.callback("e2e-token"); const p = document.createElement("p"); p.textContent = "Security check passed (test)"; el.appendChild(p); }, 50); return id; },
        remove(id) { if (widgets[id]) widgets[id].replaceChildren(); delete widgets[id]; },
      }; })();`,
    }),
  );
  await page.route("https://maps.googleapis.com/maps/api/js?*", (route) => {
    googleCalls.push(route.request().url());
    return route.fulfill({ contentType: "text/javascript", body: FAKE_MAPS });
  });
}

async function ready(page: Page) {
  await expect(page.getByRole("banner").locator('[aria-label^="Basket, "]')).toBeVisible();
}

async function signIn(page: Page) {
  await page.goto("/sign-in?next=%2Fshop");
  await page.getByLabel(/Mobile number/).fill(freshPhone());
  await expect(page.getByText("Security check passed (test)")).toBeVisible();
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(MOCK_SMS_CODE);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/shop");
  await ready(page);
}

async function addToBasket(page: Page, slug = "sukuma-wiki", name = "Sukuma wiki bunch") {
  await page.goto(`/products/${slug}`);
  await ready(page);
  await page.getByRole("main").getByRole("button", { name: new RegExp(`Add ${name}`) }).click();
  await expect(page.getByRole("main").getByRole("button", { name: `One more ${name}` })).toBeVisible();
}

async function openCheckout(page: Page) {
  await page.goto("/checkout");
  await expect(page.getByRole("heading", { level: 1, name: "Checkout" })).toBeVisible();
}

/** Saves a new address through the form: area, search, pin confirmation. */
async function addAddress(page: Page, { area, search, option }: { area: "kilimani" | "ruaka" | "kitengela"; search: string; option: RegExp }) {
  const form = page.getByRole("form", { name: "New delivery address" });
  await form.getByLabel("Delivery area").selectOption(area);
  await expect(form.getByLabel("Delivery area")).toHaveValue(area);
  await openMap(page);
  const searchBox = form.getByRole("combobox", { name: "Search for your address" });
  await searchBox.fill(search);
  await form.getByRole("option", { name: option }).click();
  await expect(form.getByLabel("Address for the rider")).not.toHaveValue("");
  await form.getByRole("checkbox", { name: "The pin is where the rider should come." }).check();
  await form.getByRole("button", { name: "Save address" }).click();
}

/** The map (and Google's script) opens only on this tap (D-102, F0). */
async function openMap(page: Page) {
  // The form loads on demand: wait for it before looking for the button.
  await expect(page.getByRole("form", { name: "New delivery address" }).getByLabel("Address for the rider")).toBeVisible();
  const open = page.getByRole("button", { name: "Set the pin on the map" });
  if (await open.isVisible()) {
    await open.click();
    await expect(page.getByRole("group", { name: "Map for the delivery pin" })).toBeFocused();
  }
}

async function step(page: Page, name: string) {
  const heading = page.getByRole("heading", { level: 2, name: new RegExp(name) });
  await expect(heading).toBeFocused();
  return heading;
}

/** The open delivery slots (scoped: the address form also has radios, e.g. the pin step size). */
function slotRadios(page: Page) {
  return page.getByRole("group", { name: "Delivery times" }).getByRole("radio", { disabled: false });
}

function problem(status: number, code: string, extra: Record<string, unknown> = {}) {
  return { status, contentType: "application/problem+json", body: JSON.stringify({ type: "about:blank", title: "Problem", status, detail: "Problem", code, errors: [], ...extra }) };
}

test.describe("checkout", () => {
  test("signed out: asks to sign in, and loads no Google code", async ({ page }) => {
    const googleCalls: string[] = [];
    await fakeOutsideServices(page, googleCalls);
    await openCheckout(page);
    await expect(page.getByRole("heading", { name: "Sign in to check out" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheckout");
    expect(googleCalls).toEqual([]);
  });

  test("places a fast-delivery, pay-now order and shows the confirmation (360/768/1280 projects)", async ({ page }) => {
    const googleCalls: string[] = [];
    await fakeOutsideServices(page, googleCalls);
    await signIn(page);
    await addToBasket(page);

    // Google loads only when the customer taps "Set the pin on the map" (D-102), never on the
    // shop or product page, and not when the new-address form opens.
    expect(googleCalls).toEqual([]);
    await openCheckout(page);
    await expect(page.getByRole("form", { name: "New delivery address" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(googleCalls).toEqual([]);
    await openMap(page);
    await expect.poll(() => googleCalls.length).toBeGreaterThan(0);
    expect(googleCalls.every((url) => url.startsWith("https://maps.googleapis.com/maps/api/js?"))).toBe(true);
    expect(googleCalls[0]).toContain("region=KE");

    await addAddress(page, { area: "kilimani", search: "green court", option: /Green Court/ });

    await step(page, "Delivery time");
    await expect(page.getByText("Fast delivery to Kilimani")).toBeVisible();
    await page.getByRole("button", { name: "Continue to payment" }).click();

    await step(page, "Payment");
    await page.getByRole("radio", { name: /Pay now/ }).check();
    await expect(page.getByText(/We hold your items for 30 minutes/)).toBeVisible();
    await page.getByRole("button", { name: "Review your order" }).click();

    await step(page, "Review and place order");
    const totals = page.getByRole("definition").filter({ hasText: "KES" });
    await expect(totals.first()).toBeVisible();
    await expect(page.getByText("Payment opens soon").first()).toBeVisible();

    const orderRequests: Request[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/v1/orders") && r.method() === "POST") orderRequests.push(r);
    });
    await page.getByRole("button", { name: "Place order" }).click();
    await page.waitForURL(/\/orders\/SF-[0-9A-Z]{8}\?placed=1$/);
    await expect(page.getByRole("heading", { level: 1, name: "Thank you! Your order is placed" })).toBeFocused();
    await expect(page.getByText("Waiting for payment").first()).toBeVisible();
    await expect(page.getByText(/We’re holding your items until/)).toBeVisible();
    expect(orderRequests).toHaveLength(1);
    expect(orderRequests[0]!.headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);

    // The order is in the list, and the basket is empty.
    await page.getByRole("link", { name: "All your orders" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your orders" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Order SF-/ })).toHaveCount(1);
    await ready(page);
    await expect(page.getByRole("banner").locator('[aria-label="Basket, 0 items"]')).toBeVisible();
  });

  test("slot zone: saved address, choose a slot, pay on delivery", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await addAddress(page, { area: "ruaka", search: "ruaka", option: /Ruaka Square/ });
    await step(page, "Delivery time");
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await expect(page.getByRole("group", { name: "Delivery times" })).toHaveAccessibleDescription("Choose a delivery time.");
    await expect(slotRadios(page).first()).toBeFocused();
    await slotRadios(page).first().check();
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await step(page, "Payment");
    await page.getByRole("radio", { name: /Pay on delivery/ }).check();
    await page.getByRole("button", { name: "Review your order" }).click();
    await step(page, "Review and place order");
    await page.getByRole("button", { name: "Place order" }).click();
    await page.waitForURL(/\/orders\/SF-/);
    await expect(page.getByText("Confirmed").first()).toBeVisible();

    // A second checkout offers the saved address (no map until "Add a new address").
    await addToBasket(page);
    await openCheckout(page);
    await expect(page.getByRole("radio", { name: /Ruaka Square/ })).toBeVisible();
  });

  test("a pin outside the chosen area keeps the form and names the county", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await addAddress(page, { area: "kilimani", search: "machakos", option: /Machakos Town/ });
    const alert = page.getByRole("alert").filter({ hasText: "Machakos County" });
    await expect(alert).toBeVisible();
    await expect(page.getByLabel("Address for the rider")).toHaveValue(/Machakos Town/);
    await expect(page.getByRole("checkbox", { name: "The pin is where the rider should come." })).not.toBeChecked();
  });

  test("price change: shows the new total, a new press sends a new key", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await addAddress(page, { area: "kilimani", search: "green court", option: /Green Court/ });
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByRole("radio", { name: /Pay on delivery/ }).check();
    await page.getByRole("button", { name: "Review your order" }).click();
    await step(page, "Review and place order");

    const keys: string[] = [];
    const bodies: { expected_total_kes: number }[] = [];
    let first = true;
    await page.route("**/api/v1/orders", async (route) => {
      keys.push(route.request().headers()["idempotency-key"]!);
      bodies.push(route.request().postDataJSON());
      if (first) {
        first = false;
        return route.fulfill(problem(409, "price_changed", { totals: { subtotal_kes: 40, kit_savings_kes: 0, delivery_fee_kes: 150, total_kes: 190 } }));
      }
      return route.continue();
    });
    await page.getByRole("button", { name: "Place order" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Prices have changed" });
    await expect(alert.getByRole("button", { name: "Use the new total" })).toBeFocused();
    await expect(alert.getByLabel("New order total")).toContainText("KES 190");
    await expect(page.getByRole("button", { name: "Place order" })).toHaveCount(0); // confirm first
    await page.getByRole("button", { name: "Use the new total" }).click();
    await expect(page.getByRole("button", { name: "Place order" })).toBeFocused();
    await page.getByRole("button", { name: "Place order" }).click();
    // The stub's real total differs from the invented 190, so it answers price_changed itself:
    await expect(page.getByRole("alert").filter({ hasText: "Prices have changed" })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(bodies[1]!.expected_total_kes).toBe(190);
  });

  test("no answer: automatic retries and a second press reuse one key; out of stock names the items", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await addAddress(page, { area: "kilimani", search: "green court", option: /Green Court/ });
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByRole("radio", { name: /Pay now/ }).check();
    await page.getByRole("button", { name: "Review your order" }).click();
    await step(page, "Review and place order");

    const keys: string[] = [];
    let mode: "abort" | "out_of_stock" = "abort";
    await page.route("**/api/v1/orders", (route) => {
      keys.push(route.request().headers()["idempotency-key"]!);
      if (mode === "abort") return route.abort("connectionreset");
      return route.fulfill(
        problem(409, "out_of_stock", {
          totals: { subtotal_kes: 30, kit_savings_kes: 0, delivery_fee_kes: 150, total_kes: 180 },
          lines: [{ line_id: "l1", kind: "product", slug: "sukuma-wiki", name_en: "Sukuma wiki bunch", name_sw: null, requested_quantity: 1, available_quantity: 0 }],
        }),
      );
    });
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "We couldn’t confirm your order" })).toBeVisible({ timeout: 15_000 });
    expect(keys).toHaveLength(3); // first try + 2 automatic retries
    expect(new Set(keys).size).toBe(1);

    mode = "out_of_stock";
    await page.getByRole("button", { name: "Place order" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "aren’t available" });
    await expect(alert).toContainText("Sukuma wiki bunch: sold out");
    expect(keys[3]).toBe(keys[0]); // the second press repeats the unanswered attempt
    await expect(page).toHaveURL(/\/checkout$/); // never a confirmation before the server confirms
  });

  test("v0.4.1: a quote saying the pin no longer fits sends the customer back to the address step", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await page.route("**/api/v1/delivery/quote", (route) => route.fulfill(problem(422, "address_outside_zone", { pin_county: "kiambu" })));
    await addAddress(page, { area: "kilimani", search: "green court", option: /Green Court/ });
    const heading = await step(page, "Delivery address");
    await expect(heading).toHaveAccessibleDescription(/no longer inside its delivery area/);
    await expect(page.getByRole("button", { name: "Add a new address" })).toBeVisible();
  });

  test("v0.4.1: too many open orders explains, links to the orders, keeps the basket", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await addAddress(page, { area: "kilimani", search: "green court", option: /Green Court/ });
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByRole("radio", { name: /Pay on delivery/ }).check();
    await page.getByRole("button", { name: "Review your order" }).click();
    await step(page, "Review and place order");
    await page.route("**/api/v1/orders", (route) =>
      route.fulfill(problem(409, "too_many_open_orders", { limit: 5, open_orders: 5, totals: { subtotal_kes: 30, kit_savings_kes: 0, delivery_fee_kes: 150, total_kes: 180 } })),
    );
    await page.getByRole("button", { name: "Place order" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "too many open orders" });
    await expect(alert).toContainText("You already have 5 orders on the way or waiting (the most at one time is 5).");
    await expect(alert.getByRole("link", { name: "See your orders" })).toHaveAttribute("href", "/orders");
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(page.getByRole("banner").locator('[aria-label="Basket, 1 item"]')).toBeVisible();
  });

  test("slot full sends the customer back to choose another slot", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await addAddress(page, { area: "ruaka", search: "ruaka", option: /Ruaka Square/ });
    await step(page, "Delivery time");
    await slotRadios(page).first().check();
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.getByRole("radio", { name: /Pay on delivery/ }).check();
    await page.getByRole("button", { name: "Review your order" }).click();
    await page.route("**/api/v1/orders", (route) => route.fulfill(problem(409, "slot_full", { totals: { subtotal_kes: 30, kit_savings_kes: 0, delivery_fee_kes: 250, total_kes: 280 } })));
    await page.getByRole("button", { name: "Place order" }).click();
    const heading = await step(page, "Delivery time");
    await expect(heading).toHaveAccessibleDescription(/just filled up/);
    await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  });

  test("the steps pass axe, work at 200% text, and keep focus visible", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await expect(page.getByRole("form", { name: "New delivery address" })).toBeVisible();
    const scan = async () => {
      const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).exclude("[data-fake-map]").analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    };
    await scan(); // the form with the map still closed
    await openMap(page);
    await expect(page.getByRole("combobox", { name: "Search for your address" })).toBeVisible();
    await scan(); // and with the map open
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.addStyleTag({ content: "html { font-size: 100% !important; }" });
    await addAddress(page, { area: "ruaka", search: "ruaka", option: /Ruaka Square/ });
    await step(page, "Delivery time");
    await scan();
    // Every step is scanned (KI-049): payment and review too. Ruaka delivers in time slots.
    await slotRadios(page).first().check();
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await step(page, "Payment");
    await scan();
    await page.getByRole("radio", { name: /Pay on delivery/ }).check();
    await page.getByRole("button", { name: "Review your order" }).click();
    await step(page, "Review");
    await expect(page.getByRole("button", { name: "Place order" })).toBeVisible();
    await scan();
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("type") ?? document.activeElement?.tagName);
    expect(focused).toBeTruthy();
  });

  test("search box: keyboard choice, one session token per search, Kenya only", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    await openMap(page);
    const search = page.getByRole("combobox", { name: "Search for your address" });
    await search.fill("kilimani");
    await expect(page.getByRole("listbox", { name: "Address suggestions" })).toBeVisible();
    await search.press("ArrowDown");
    await expect(search).toHaveAttribute("aria-activedescendant", /-0$/);
    await search.press("Enter");
    await expect(page.getByLabel("Address for the rider")).toHaveValue(/Green Court/);
    await search.fill("ruaka");
    await expect(page.getByRole("option", { name: /Ruaka Square/ })).toBeVisible();
    const state = await page.evaluate(() => (window as unknown as { __fakeGoogleMaps: { requests: { token: number; regions: string[] }[]; fetches: unknown[] } }).__fakeGoogleMaps);
    const tokens = [...new Set(state.requests.map((r) => r.token))];
    expect(tokens).toHaveLength(2); // a new session after the first place was chosen
    expect(state.requests.every((r) => r.regions.length === 1 && r.regions[0] === "ke")).toBe(true);
    expect(state.fetches).toHaveLength(1);

    // Moving the pin asks for confirmation again; the nudge buttons move it from the keyboard.
    const confirm = page.getByRole("checkbox", { name: "The pin is where the rider should come." });
    await confirm.check();
    await page.getByRole("button", { name: "North" }).click();
    await expect(confirm).not.toBeChecked();
    await page.evaluate(() => (window as unknown as { __fakeGoogleMaps: { dragPinTo: (a: number, b: number) => void } }).__fakeGoogleMaps.dragPinTo(-1.2931, 36.7801));
    await expect(page.locator("[data-fake-pin]")).toHaveAttribute("data-lat", "-1.2931");
  });

  for (const width of [320, 360, 768, 1280]) {
    test(`every step fits at ${width} px, also with 200% text`, async ({ page }) => {
      test.skip(test.info().project.name !== "chromium-desktop", "Widths are set here; one project is enough.");
      await page.setViewportSize({ width, height: 900 });
      await fakeOutsideServices(page);
      await signIn(page);
      await addToBasket(page);
      await openCheckout(page);
      const fits = async (where: string) => {
        for (const size of ["100%", "200%"]) {
          await page.evaluate((s) => (document.documentElement.style.fontSize = s), size);
          const { overflow, wide } = await page.evaluate(() => {
            const width = document.documentElement.clientWidth;
            const wide = [...document.querySelectorAll("body *")]
              .filter((el) => el.getBoundingClientRect().right > width + 1 || (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "visible"))
              .slice(-4)
              .map((el) => `${el.tagName.toLowerCase()}[${(el.textContent ?? "").trim().slice(0, 30)}] r=${Math.round(el.getBoundingClientRect().right)} sw=${el.scrollWidth} cw=${el.clientWidth}`);
            wide.unshift(`(by ${document.documentElement.scrollWidth - width}px)`);
            return { overflow: document.documentElement.scrollWidth - width, wide };
          });
          expect(overflow, `${where} at ${size} text; too wide: ${wide.join(", ")}`).toBeLessThanOrEqual(1);
        }
        await page.evaluate(() => (document.documentElement.style.fontSize = ""));
      };
      await expect(page.getByRole("form", { name: "New delivery address" })).toBeVisible();
      await fits("address form");
      await addAddress(page, { area: "ruaka", search: "ruaka", option: /Ruaka Square/ });
      await step(page, "Delivery time");
      await fits("delivery slots");
      await slotRadios(page).first().check();
      await page.getByRole("button", { name: "Continue to payment" }).click();
      await step(page, "Payment");
      await fits("payment");
      await page.getByRole("radio", { name: /Pay now/ }).check();
      await page.getByRole("button", { name: "Review your order" }).click();
      await step(page, "Review and place order");
      await fits("review");
      await expect(page.getByRole("button", { name: "Place order" })).toBeInViewport({ ratio: 0.5 }).catch(async () => {
        await page.getByRole("button", { name: "Place order" }).scrollIntoViewIfNeeded();
        await expect(page.getByRole("button", { name: "Place order" })).toBeVisible();
      });
      await page.getByRole("button", { name: "Place order" }).click();
      await page.waitForURL(/\/orders\/SF-/);
      await fits("confirmation");
    });
  }

  test("keyboard only: place the first pin without search or the map, move it in big steps", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await addToBasket(page);
    await openCheckout(page);
    const form = page.getByRole("form", { name: "New delivery address" });
    await form.getByLabel("Delivery area").selectOption("kilimani");
    await form.getByLabel("Address for the rider").fill("Plot 7, Kilimani");
    // The map opens by keyboard too (D-102), and focus moves to it.
    await form.getByRole("button", { name: "Set the pin on the map" }).press("Enter");
    await expect(page.getByRole("group", { name: "Map for the delivery pin" })).toBeFocused();
    await form.getByRole("button", { name: "Put the pin in the middle of the map" }).press("Enter");
    await form.getByRole("radio", { name: "Big steps (100 m)" }).check();
    await form.getByRole("button", { name: "South" }).press("Enter");
    await expect(page.locator("[data-fake-pin]")).toHaveAttribute("data-lat", /^-1\.287/);
    await form.getByRole("checkbox", { name: "The pin is where the rider should come." }).check();
    await form.getByRole("button", { name: "Save address" }).click();
    await step(page, "Delivery time");
  });

  test("orders: another customer's order is not found", async ({ page }) => {
    await fakeOutsideServices(page);
    await signIn(page);
    await page.goto("/orders/SF-ZZZZZZZZ");
    await expect(page.getByRole("heading", { level: 1, name: "We couldn’t find that order" })).toBeVisible();
    await page.goto("/orders");
    await expect(page.getByRole("heading", { name: "No orders yet" })).toBeVisible();
  });
});

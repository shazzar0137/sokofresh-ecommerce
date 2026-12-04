import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 4 catalogue, end to end against the production build: Next.js
 * renders pages on the server from the stub backend (tests/e2e/support/
 * stub-backend.mjs, serving the shared schema-typed fixtures), and the
 * browser's own calls (search suggestions) go through the same-origin rewrite.
 */

const VISIBLE = ["Sukuma wiki bunch", "Tomatoes 1kg", "Mangoes, 4 pieces", "Ripe bananas", "Fresh milk 1L"];

/** Waits (auto-retrying) until the named product list shows exactly these products. */
async function expectProducts(page: Page, names: string[], list = "Products") {
  await expect(page.getByRole("list", { name: list }).getByRole("heading")).toHaveText(names);
}

test.describe("home page with API data", () => {
  test("shows the sections in the design's order, filled from the API", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
      "Tonight’s plate, one tap",
      "Fresh from the soko",
      "Why Nairobi shops with us",
    ]);
    await expect(page.getByRole("list", { name: "Store announcements" })).toContainText("Free delivery from KES 1,500");
    await expectProducts(page, VISIBLE, "Featured products");
    await expect(page.getByRole("list", { name: "Meal kits" }).getByRole("article")).toHaveCount(2);
    // The product with an invalid price is never shown.
    await expect(page.getByText("Tilapia 1kg")).toHaveCount(0);
    // Fixture records are not demo records: no demo banner.
    await expect(page.locator("[data-demo-banner]")).toHaveCount(0);
  });

  test("a category tab opens the shop filtered by that category", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Product categories" }).getByRole("link", { name: /Matunda/ }).click();
    await expect(page).toHaveURL(/\/shop\?category=matunda$/);
    await expectProducts(page, ["Mangoes, 4 pieces", "Ripe bananas"]);
  });
});

test.describe("shop: filters, search and URL state", () => {
  test("category, sort and refresh: the address is the state", async ({ page }) => {
    await page.goto("/shop");
    await page.getByRole("link", { name: /Mboga/ }).click();
    await expect(page).toHaveURL(/category=mboga/);
    await expect(page.getByRole("link", { name: /Mboga/ })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "Price: high to low" }).click();
    await expect(page).toHaveURL(/category=mboga&ordering=-price/);
    await expectProducts(page, ["Tomatoes 1kg", "Sukuma wiki bunch"]);
    await page.reload();
    await expectProducts(page, ["Tomatoes 1kg", "Sukuma wiki bunch"]);
    await page.goBack();
    await expect(page).toHaveURL(/category=mboga$/);
  });

  test("search in Swahili; the term stays in the box after search and refresh (UX-5)", async ({ page }) => {
    await page.goto("/");
    const box = page.getByRole("combobox", { name: "Search products" });
    await box.fill("nyanya");
    await box.press("Enter");
    await expect(page).toHaveURL(/\/shop\?q=nyanya$/);
    await expectProducts(page, ["Tomatoes 1kg"], "Search results for nyanya");
    await expect(box).toHaveValue("nyanya");
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Search products" })).toHaveValue("nyanya");
  });

  test("search terms are shown as text, never run as HTML", async ({ page }) => {
    let dialogOpened = false;
    page.on("dialog", (d) => {
      dialogOpened = true;
      void d.dismiss();
    });
    await page.goto('/shop?q=sukuma <img src=x onerror="alert(1)">');
    await expect(page.getByRole("heading", { level: 2 })).toContainText('<img src=x onerror="alert(1)">');
    // The term is text inside the heading, never an element.
    expect(await page.getByRole("heading", { level: 2 }).locator("img").count()).toBe(0);
    expect(dialogOpened).toBe(false);
  });

  test("suggestions come through the same-origin API and work with the keyboard", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => r.url().includes("/api/v1/products") && calls.push(new URL(r.url()).origin));
    await page.goto("/meal-kits");
    const box = page.getByRole("combobox", { name: "Search products" });
    await box.click();
    await box.pressSequentially("ma");
    const list = page.getByRole("listbox", { name: "Search suggestions" });
    await expect(list.getByRole("option").first()).toBeVisible();
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await box.press("ArrowDown");
    await expect(list.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    const first = (await list.getByRole("option").first().locator("span").first().textContent())!;
    await box.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/shop\\?q=${encodeURIComponent(first).replace(/%20/g, "(%20|\\+)")}`));
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls)).toEqual(new Set([new URL(page.url()).origin]));
  });

  test("empty results suggest other searches", async ({ page }) => {
    await page.goto("/shop?q=zzzz");
    await expect(page.getByRole("heading", { name: "No products match “zzzz”" })).toBeVisible();
    await page.getByRole("list", { name: "Suggested searches" }).getByRole("link", { name: "sukuma" }).click();
    await expect(page).toHaveURL(/\/shop\?q=sukuma$/);
    await expectProducts(page, ["Sukuma wiki bunch"], "Search results for sukuma");
  });

  test("one letter shows a hint and all products", async ({ page }) => {
    await page.goto("/shop?q=m");
    await expect(page.getByText(/Type at least 2 letters/)).toBeVisible();
    await expectProducts(page, VISIBLE);
  });

  test("a page past the end offers the first page", async ({ page }) => {
    await page.goto("/shop?page=9");
    await expect(page.getByRole("heading", { name: "That page doesn’t exist" })).toBeVisible();
    await page.getByRole("link", { name: "Go to the first page" }).click();
    await expect(page).toHaveURL(/\/shop$/);
  });

  test("/search?q= redirects to the shop search", async ({ page }) => {
    await page.goto("/search?q=maembe");
    await expect(page).toHaveURL(/\/shop\?q=maembe$/);
    await expectProducts(page, ["Mangoes, 4 pieces"], "Search results for maembe");
  });
});

test.describe("loading states (QA-9)", () => {
  test("a slow API shows the loading placeholder, then the results, without breaking the page", async ({ page }) => {
    // A unique term per run, so the 30-second shared cache never answers instantly.
    const term = `slow${Date.now()}`;
    await page.goto(`/shop?q=${term}`, { waitUntil: "commit" });
    await expect(page.getByRole("main").getByText("Loading products…")).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("heading", { name: `No products match “${term}”` })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("main").getByText("Loading products…")).toHaveCount(0);
  });
});

test.describe("API failures are handled per section", () => {
  test("503 from the backend: friendly message, the rest of the page works", async ({ page }) => {
    const response = await page.goto("/shop?q=fail-503");
    expect(response?.status()).toBe(200);
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toContainText("We couldn’t load the products");
    await expect(alert).toContainText("SokoFresh is briefly unavailable");
    await expect(alert).not.toContainText(/503|service_unavailable|stub/i);
    await expect(page.getByRole("navigation", { name: "Product categories" })).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
  });

  test("backend connection dropped: message and a retry link", async ({ page }) => {
    await page.goto("/shop?q=fail-network");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("We couldn’t load the products");
    await expect(page.getByRole("main").getByRole("alert").getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/shop?q=fail-network");
  });
});

test.describe("product cards and the Add control (basket is Phase 5)", () => {
  test("Add names the product and never claims success", async ({ page }) => {
    await page.goto("/shop");
    const add = page.getByRole("button", { name: "Add Tomatoes 1kg to basket" });
    await add.click();
    await expect(page.getByRole("status").filter({ hasText: "not added" })).toHaveText(/Tomatoes 1kg: not added\. Online ordering opens soon/);
    await expect(page.getByRole("link", { name: "Basket" })).toBeVisible(); // still no invented count
    await expect(page.getByText(/added to (your )?basket/i)).toHaveCount(0);
  });

  test("sold-out products are listed but cannot be added", async ({ page }) => {
    await page.goto("/shop?category=matunda");
    const card = page.getByRole("article", { name: "Ripe bananas" });
    await expect(card.getByRole("button", { name: "Ripe bananas is sold out" })).toBeDisabled();
  });

  test("a product photo from the allowed media host goes through the image optimiser (F-14, QA-2)", async ({ page, request }) => {
    await page.goto("/shop?category=maziwa-mayai");
    const photo = page.getByRole("article", { name: "Fresh milk 1L" }).getByRole("img", { name: "A one-litre bottle of fresh milk" });
    await expect(photo).toBeAttached();
    const src = (await photo.getAttribute("src"))!;
    expect(src).toMatch(/^\/_next\/image\?url=https%3A%2F%2Fmedia\.example\.test%2F/);
    // Allowed host: the optimiser accepts the URL (it then fails to reach the made-up host,
    // which is fine). A host that is not allowed is refused with 400.
    expect((await request.get(src)).status()).not.toBe(400);
    const notAllowed = src.replace("media.example.test", "evil.example.test");
    expect((await request.get(notAllowed)).status()).toBe(400);
    // Cards without a photo show the decorative drawing, not a broken image.
    await page.goto("/shop?category=mboga");
    expect(await page.getByRole("list", { name: "Products" }).getByRole("img").count()).toBe(0);
  });

  test("prices: old price only when higher, discount from the API", async ({ page }) => {
    await page.goto("/shop");
    await expect(page.getByRole("article", { name: "Sukuma wiki bunch" })).toContainText(/Save 40%/);
    await expect(page.getByRole("article", { name: "Fresh milk 1L" })).not.toContainText(/Save|was/);
  });

  test("a kit with a sold-out item says which one and cannot be added", async ({ page }) => {
    await page.goto("/meal-kits");
    const kit = page.getByRole("article", { name: "Fruit bowl" });
    await expect(kit).toContainText("Ripe bananas is sold out");
    await expect(kit.getByRole("button")).toBeDisabled();
    await expect(page.getByRole("article", { name: "Ugali na sukuma" })).toContainText(/Save KES\s40/);
  });
});

test.describe("delivery-area picker (no Maps)", () => {
  test("choose an area: header and hero agree, the estimate comes from the API, and it survives reload", async ({ page }) => {
    await page.goto("/");
    const hero = page.getByRole("group", { name: "Where should we deliver?" });
    await hero.getByRole("button", { name: /Choose your area/ }).click();
    const dialog = page.getByRole("dialog", { name: "Where should we deliver?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("searchbox", { name: "Search areas" })).toBeFocused();
    await dialog.getByRole("searchbox").fill("banana");
    await dialog.getByRole("button", { name: /Ruaka/ }).click();
    await expect(dialog).toBeHidden();
    await expect(hero.getByRole("button", { name: /Ruaka/ })).toBeFocused();
    await expect(hero).toContainText("Delivered in time slots");
    await expect(hero).not.toContainText(/minutes/);
    await expect(page.getByRole("banner").getByRole("button", { name: "Delivery area: Ruaka" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("banner").getByRole("button", { name: "Delivery area: Ruaka" })).toBeVisible();
  });

  test("keyboard: open, Escape closes, focus returns", async ({ page }) => {
    await page.goto("/shop");
    const trigger = page.getByRole("banner").getByRole("button", { name: /Delivery area/ });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("no request leaves the storefront's own origin (no Google Maps, no trackers)", async ({ page, baseURL }) => {
    const foreign: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith(baseURL!) && !r.url().startsWith("data:")) foreign.push(r.url());
    });
    await page.goto("/");
    await page.getByRole("group", { name: "Where should we deliver?" }).getByRole("button").first().click();
    await page.getByRole("dialog").getByRole("button", { name: /Kilimani/ }).click();
    await page.goto("/shop?q=sukuma");
    await page.goto("/meal-kits");
    expect(foreign).toEqual([]);
  });
});

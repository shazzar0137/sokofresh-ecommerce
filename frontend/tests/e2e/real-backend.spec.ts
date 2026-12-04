import { expect, test } from "@playwright/test";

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

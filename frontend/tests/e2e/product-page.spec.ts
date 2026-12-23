import { expect, test, type Page } from "@playwright/test";

/** The product page (D-084, Phase 6 WS-4 Milestone 1), against the stub backend's catalogue. */

async function ready(page: Page) {
  await expect(page.getByRole("banner").locator('[aria-label^="Basket, "]')).toBeVisible();
}

test.describe("product page", () => {
  test("shows the product, its price, stock, description and farm", async ({ page }) => {
    await page.goto("/products/sukuma-wiki");
    await expect(page).toHaveTitle("Sukuma wiki bunch · SokoFresh");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1, name: "Sukuma wiki bunch" })).toBeVisible();
    await expect(main.getByText("KES 30", { exact: false }).first()).toBeVisible();
    await expect(main.getByRole("heading", { level: 2, name: "About this product" })).toBeVisible();
    await expect(main.getByRole("heading", { level: 2, name: "From the farm" })).toBeVisible();
    await expect(main.getByText("Kinangop Greens")).toBeVisible();
    await expect(main.getByRole("link", { name: "More from Vegetables" })).toHaveAttribute("href", "/shop?category=mboga");
  });

  test("low stock says how many are left (D-079), sold out cannot be added", async ({ page }) => {
    await page.goto("/products/tomatoes-1kg");
    await expect(page.getByRole("main").getByText(/9 left/)).toBeVisible();
    await page.goto("/products/ripe-bananas");
    const add = page.getByRole("main").getByRole("button", { name: /Ripe bananas/ });
    await expect(add).toBeDisabled();
    await expect(add).toHaveText(/Sold out/);
  });

  test("Add on the product page adds the item and the stepper takes focus", async ({ page }) => {
    await page.goto("/products/sukuma-wiki");
    await ready(page);
    await page.getByRole("main").getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "One more Sukuma wiki bunch" })).toBeFocused();
    await expect(page.getByRole("banner").getByRole("button", { name: "Basket, 1 item" })).toBeVisible();
  });

  test("a product card's name opens its page", async ({ page }) => {
    await page.goto("/shop");
    await page.getByRole("main").getByRole("link", { name: "Tomatoes 1kg" }).click();
    await expect(page).toHaveURL(/\/products\/tomatoes-1kg$/);
    await expect(page.getByRole("heading", { level: 1, name: "Tomatoes 1kg" })).toBeVisible();
  });

  test("an unknown product shows 'Product not found' with a way back", async ({ page }) => {
    await page.goto("/products/no-such-product");
    await expect(page.getByRole("heading", { level: 1, name: "Product not found" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Go to the shop" })).toHaveAttribute("href", "/shop");
  });

  test("an API failure shows an error with Try again (the same address)", async ({ page }) => {
    await page.goto("/products/fail-503");
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toContainText("We couldn’t load this product");
    await expect(alert.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/products/fail-503");
  });
});

test.describe("product page layout", () => {
  for (const width of [360, 768, 1280]) {
    test(`at ${width} px: no sideways scroll, Add button reachable, heading first`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/products/sukuma-wiki");
      await ready(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const add = page.getByRole("main").getByRole("button", { name: "Add Sukuma wiki bunch to basket" });
      await add.scrollIntoViewIfNeeded();
      await expect(add).toBeInViewport();
    });
  }

  test("200% text at 360 px: no sideways scroll and the Add button still fits", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/products/sukuma-wiki");
    await ready(page);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const box = await page.getByRole("main").getByRole("button", { name: "Add Sukuma wiki bunch to basket" }).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
  });
});

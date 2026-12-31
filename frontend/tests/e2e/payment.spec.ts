import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * F1 pay screen end to end (contract v0.5.0 P-1), against the production build
 * and the stub backend's payment mock. The stub plays the staff decision
 * (POST /__stub/orders/:ref/decide); the real Django answers P-1 with 501 until
 * Phase 7 B1, so this does NOT prove the real backend.
 *
 * Made-up customer numbers and made-up M-Pesa codes only. The Pochi number shown
 * is the stub's invented one (src/mocks/fixtures/checkout.ts, MOCK_POCHI).
 */

const STUB = `http://127.0.0.1:${process.env.STUB_BACKEND_PORT ?? 8765}`;
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const MOCK_SMS_CODE = "123456"; // src/mocks/fixtures/store.ts

let counter = 0;
function freshPhone(): string {
  counter += 1;
  const n = ((Date.now() % 10_000) * 100 + test.info().workerIndex * 10 + counter + 70) % 1_000_000;
  return `+254714${String(n).padStart(6, "0")}`;
}

/** A made-up 10-character M-Pesa code, different in every test (the stub is shared, and a code counts once). */
function freshCode(): string {
  counter += 1;
  return `TEST${String((Date.now() * 7 + test.info().workerIndex * 1000 + counter) % 1_000_000).padStart(6, "0")}`;
}

/** Signs in a made-up customer through the site's own rewrites and places a pay-now order. */
async function placePayNowOrder(page: Page): Promise<string> {
  const csrf = async () => (await page.context().cookies()).find((c) => c.name === "csrftoken")?.value ?? "";
  const post = async (path: string, data: unknown, headers: Record<string, string> = {}) =>
    page.request.post(path, { data, headers: { "X-CSRFToken": await csrf(), ...headers } });
  await page.request.get("/_allauth/browser/v1/auth/session");
  expect((await post("/_allauth/browser/v1/auth/code/request", { phone: freshPhone() }, { "X-Turnstile-Token": "stub-pass" })).status()).toBeLessThan(500);
  expect((await post("/_allauth/browser/v1/auth/code/confirm", { code: MOCK_SMS_CODE })).status()).toBe(200);
  expect((await post("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 })).ok()).toBe(true);
  const address = await post("/api/v1/addresses", { label: "Home", address_text: "Plot 12, Test Road", zone: "kilimani", pin_confirmed: true, place_id: null, latitude: "-1.292100", longitude: "36.782100" });
  const { id } = (await address.json()) as { id: string };
  const quote = (await (await post("/api/v1/delivery/quote", { address: id })).json()) as { total_kes: number };
  const placed = await post("/api/v1/orders", { address: id, payment_timing: "pay_now", slot: null, expected_total_kes: quote.total_kes }, { "Idempotency-Key": crypto.randomUUID() });
  expect(placed.status()).toBe(201);
  return ((await placed.json()) as { reference: string }).reference;
}

async function decide(page: Page, reference: string, decision: "found" | "not_found") {
  expect((await page.request.post(`${STUB}/__stub/orders/${reference}/decide`, { data: { decision } })).status()).toBe(204);
}

async function noAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

for (const width of [360, 390, 768]) {
  test.describe(`pay with M-Pesa at ${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("details, copy, send a code, checked, then paid; a code not found asks again", async ({ page }) => {
      const mobile = test.info().project.name === "chromium-mobile";
      test.skip(mobile !== (width < 768), "each width once: phones on the mobile project, 768 px on desktop");
      const reference = await placePayNowOrder(page);
      await page.goto(`/orders/${reference}?placed=1`);

      const panel = page.getByRole("region", { name: "Pay with M-Pesa" });
      await expect(panel).toBeVisible();
      await expect(panel.getByText("0700000999")).toBeVisible(); // the stub's invented Pochi number
      await expect(panel.getByText(/Time left to pay: about \d+ minutes/)).toBeVisible();
      await expect(panel.getByText("M-Pesa charges may apply.")).toBeVisible();
      await expect(page.getByText(/haven.t been charged/i)).toHaveCount(0);
      // Nothing is wider than the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await noAxeViolations(page);

      // Keyboard only: open the field, type a made-up code, send.
      await panel.getByRole("button", { name: "I’ve paid: enter the M-Pesa code" }).focus();
      await page.keyboard.press("Enter");
      const field = page.getByLabel("M-Pesa code", { exact: true });
      await expect(field).toBeFocused();
      const first = freshCode();
      await field.fill(`${first.slice(0, 4)} ${first.slice(4)}`); // spaces are removed by the screen
      await page.keyboard.press("Enter");
      const checking = page.getByRole("heading", { name: "We’re checking your payment" });
      await expect(checking).toBeFocused();
      await noAxeViolations(page);

      // Staff could not find it: after a refresh, back to paying, with the tries left.
      await decide(page, reference, "not_found");
      await page.reload();
      await expect(page.getByRole("heading", { name: "We couldn’t find that payment" })).toBeVisible();
      await expect(page.getByText("Check the code in your M-Pesa message and send it again. You can send 2 more codes.")).toBeVisible();

      // A second code; staff find it.
      await page.getByRole("button", { name: "I’ve paid: enter the M-Pesa code" }).click();
      await page.getByLabel("M-Pesa code", { exact: true }).fill(freshCode());
      await page.getByRole("button", { name: "Send code" }).click();
      await expect(page.getByRole("heading", { name: "We’re checking your payment" })).toBeVisible();
      await decide(page, reference, "found");
      await page.reload();
      await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
      await expect(page.getByText("Thank you. Your order is confirmed.")).toBeVisible();
      await noAxeViolations(page);
    });
  });
}

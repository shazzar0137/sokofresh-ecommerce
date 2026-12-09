// @vitest-environment node
import { describe, expect, it } from "vitest";

import { products } from "@/mocks/fixtures/catalogue";
import { mockStore } from "@/mocks/handlers";

import { responseSchema, validate } from "../support/openapi-validate";

/**
 * Every MSW mock response, checked at runtime against shared/contracts/
 * openapi.yaml (review QA-4): if the backend changes the contract, or a
 * mock drifts from it, this fails. Compile-time `satisfies` checks in the
 * fixtures catch most drift; this also checks lengths, patterns and ranges.
 */
const BACKEND = "http://127.0.0.1:8000";
/** Fixtures that are invalid on purpose (to test that the UI drops them). */
// Fixtures that break the contract on purpose, to test the mapper's own guards.
const DELIBERATELY_INVALID = new Set<string>(["tilapia-1kg"]);

async function get(path: string) {
  const response = await fetch(`${BACKEND}${path}`);
  return { status: String(response.status), body: (await response.json()) as unknown };
}

function withoutDeliberatelyInvalid(body: unknown) {
  const page = body as { results: { slug: string }[] };
  return { ...page, results: page.results.filter((p) => !DELIBERATELY_INVALID.has(p.slug)) };
}

describe("MSW responses match the OpenAPI contract", () => {
  it.each([
    ["/api/v1/health", "/api/v1/health"],
    ["/api/v1/categories", "/api/v1/categories"],
    ["/api/v1/delivery-zones", "/api/v1/delivery-zones"],
    ["/api/v1/store-settings", "/api/v1/store-settings"],
    ["/api/v1/meal-kits", "/api/v1/meal-kits?page_size=2"],
  ])("GET %s", async (path, url) => {
    const { status, body } = await get(url);
    expect(status).toBe("200");
    expect(validate(body, responseSchema(path, "get", "200"))).toEqual([]);
  });

  it("GET /api/v1/products (valid fixtures)", async () => {
    const { status, body } = await get("/api/v1/products?page_size=100");
    expect(status).toBe("200");
    expect(validate(withoutDeliberatelyInvalid(body), responseSchema("/api/v1/products", "get", "200"))).toEqual([]);
  });

  it("the contract rejects a negative price (FB-1, contract v0.3.1); the mapper still guards too", () => {
    const tilapia = products.find((p) => p.slug === "tilapia-1kg")!;
    expect(tilapia.price_kes).toBeLessThan(0);
    const page = { count: 1, next: null, previous: null, results: [tilapia] };
    expect(validate(page, responseSchema("/api/v1/products", "get", "200"))).toEqual([
      "$.results[0].price_kes: below 1",
    ]);
  });

  it("the validator itself catches drift (missing, extra, wrong-typed and out-of-enum fields)", () => {
    const schema = responseSchema("/api/v1/delivery-zones", "get", "200");
    const zone = { slug: "x", name: "X", county: "mombasa", coverage_description: null, mode: "fast", fee_kes: "150", eta_min_minutes: null, eta_max_minutes: null, is_demo: false, extra: 1 };
    const errors = validate([zone], schema).join("\n");
    expect(errors).toMatch(/county: "mombasa" not in enum/);
    expect(errors).toMatch(/fee_kes: not integer/);
    expect(errors).toMatch(/free_delivery_threshold_kes: required/);
    expect(errors).toMatch(/extra: not in the contract/);
  });

  it.each([
    ["/api/v1/products?q=x", "/api/v1/products", "422"],
    ["/api/v1/products?q=" + "a".repeat(101), "/api/v1/products", "422"],
    ["/api/v1/products?page=0", "/api/v1/products", "422"],
    ["/api/v1/products?page_size=101", "/api/v1/products", "422"],
    ["/api/v1/products?ordering=cheap", "/api/v1/products", "422"],
    ["/api/v1/products?page=99", "/api/v1/products", "404"],
    ["/api/v1/meal-kits?page=99", "/api/v1/meal-kits", "404"],
  ])("errors follow the contract: %s → %s", async (url, path, expected) => {
    const { status, body } = await get(url);
    expect(status).toBe(expected);
    expect(validate(body, responseSchema(path, "get", expected))).toEqual([]);
  });

  it("the mock enforces the backend's q length rule (F-17)", async () => {
    expect((await get("/api/v1/products?q=ma")).status).toBe("200");
    expect((await get("/api/v1/products?q=m")).status).toBe("422");
  });
});

/**
 * Phase 5 basket mocks (contract v0.3.x): every answer the mock store gives in
 * a full scenario, checked against the contract's schema for that operation
 * and status (review API-4: mocks must match the real API).
 */
describe("Basket mock responses match the OpenAPI contract", () => {
  async function call(method: string, url: string, body?: unknown) {
    const response = await fetch(`${BACKEND}${url}`, {
      method,
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: String(response.status), body: (await response.json()) as Record<string, unknown> };
  }
  const check = (path: string, method: string, result: { status: string; body: unknown }) =>
    expect(validate(result.body, responseSchema(path, method, result.status)), `${method} ${path} ${result.status}`).toEqual([]);

  it("every success and documented error in a full basket scenario", async () => {
    check("/api/v1/basket", "get", await call("GET", "/api/v1/basket"));
    const added = await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 2 });
    expect(added.status).toBe("200");
    check("/api/v1/basket/lines", "post", added);
    check("/api/v1/basket/lines", "post", await call("POST", "/api/v1/basket/lines", { meal_kit: "ugali-na-sukuma" }));
    check("/api/v1/basket/zone", "put", await call("PUT", "/api/v1/basket/zone", { zone: "kilimani" }));
    const lineId = (added.body.lines as { id: string }[])[0]!.id;
    mockStore().setPrice("sukuma-wiki", 35);
    mockStore().setStock("tomatoes-1kg", 2);
    check("/api/v1/basket/lines", "post", await call("POST", "/api/v1/basket/lines", { product: "tomatoes-1kg", quantity: 2 }));
    mockStore().setStock("tomatoes-1kg", 1);
    check("/api/v1/basket", "get", await call("GET", "/api/v1/basket")); // price_changed + limited_stock warnings
    check("/api/v1/basket/lines/{line_id}", "patch", await call("PATCH", `/api/v1/basket/lines/${lineId}`, { quantity: 3 }));
    check("/api/v1/basket/review", "post", await call("POST", "/api/v1/basket/review"));
    check("/api/v1/basket/zone", "put", await call("PUT", "/api/v1/basket/zone", { zone: null }));
    check("/api/v1/basket/lines/{line_id}", "delete", await call("DELETE", `/api/v1/basket/lines/${lineId}`));
  });

  it.each([
    ["unknown item", "post", "/api/v1/basket/lines", { product: "no-such-thing" }, "409", "item_unavailable"],
    ["over 99", "post", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 100 }, "422", "validation_error"],
    ["more than stock", "post", "/api/v1/basket/lines", { product: "tomatoes-1kg", quantity: 50 }, "409", "insufficient_stock"],
    ["unknown zone", "put", "/api/v1/basket/zone", { zone: "mombasa" }, "422", "validation_error"],
  ])("error: %s", async (_name, method, path, body, status, code) => {
    const result = await call(method.toUpperCase(), path, body);
    expect(result.status).toBe(status);
    expect(result.body.code).toBe(code);
    check(path, method, result);
  });

  it("insufficient_stock carries max_quantity (F-26)", async () => {
    const result = await call("POST", "/api/v1/basket/lines", { product: "tomatoes-1kg", quantity: 50 });
    expect(result.body.max_quantity).toBe(9);
  });

  it("unknown line id: 404", async () => {
    const result = await call("PATCH", "/api/v1/basket/lines/00000000-0000-4000-8000-999999999999", { quantity: 2 });
    expect(result.status).toBe("404");
    check("/api/v1/basket/lines/{line_id}", "patch", result);
  });

  it("writes without the CSRF header are refused (F-24)", async () => {
    const response = await fetch(`${BACKEND}/api/v1/basket/lines`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(response.status).toBe(403);
    check("/api/v1/basket/lines", "post", { status: "403", body: await response.json() });
  });
});

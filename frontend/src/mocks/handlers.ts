import { http, HttpResponse } from "msw/http";

import type { components } from "@/api/schema";

import { categories, deliveryZones, filterProducts, mealKits, paginate, productDetail, products, storeSettings } from "./fixtures/catalogue";
import { createCheckoutMock } from "./fixtures/checkout";
import { createMockStore, type MockCheckoutSettings, type MockResponse, type MockStore } from "./fixtures/store";

/**
 * MSW request handlers: mock answers for API calls during development and tests.
 *
 * Rules (ADR-0009, role brief §8):
 * - Only endpoints that exist in shared/contracts/openapi.yaml are mocked, and
 *   every body is typed with the generated contract types (fixtures use
 *   `satisfies`), so a mock cannot drift from the real API without a type error.
 * - Endpoints that are planned but not yet in the contract are NOT invented here.
 * - The mocks follow the backend's documented rules (CONTRACTS.md F-16, F-17):
 *   `q` must be 2–100 characters, `page`/`page_size` are checked, and a page
 *   past the end is 404.
 * - Every mocked response carries `X-SokoFresh-Mock: true` so it can be spotted in
 *   the browser's network tab, and the UI shows the MockDataBanner.
 * - Phase 5: the basket (contract v0.3.x) and the allauth sign-in flow
 *   (CONTRACTS.md "Sign-in flow") run on an in-memory store (fixtures/store.ts).
 *   Writes without the CSRF header are refused like Django does (F-24), so
 *   tests show the client sends it. The SMS code is MOCK_SMS_CODE.
 */

export const MOCK_HEADER = "X-SokoFresh-Mock";
const mockHeaders = { [MOCK_HEADER]: "true" };

type Health = components["schemas"]["Health"];
type ProblemDetail = components["schemas"]["ProblemDetail"];

const healthy = { status: "ok", database: "ok" } satisfies Health;

function problem(status: number, code: ProblemDetail["code"], errors: ProblemDetail["errors"] = []) {
  const body: ProblemDetail = { type: "about:blank", title: "Request failed", status, detail: "Mock problem response.", code, errors };
  return HttpResponse.json(body, { status, headers: { "Content-Type": "application/problem+json", ...mockHeaders } });
}

/** Reads page / page_size like the API: whole numbers, page ≥ 1, page_size 1–100 (F-16). */
function readPaging(url: URL, defaultSize: number): { page: number; pageSize: number } | Response {
  const page = url.searchParams.get("page") ?? "1";
  const size = url.searchParams.get("page_size") ?? String(defaultSize);
  if (!/^\d+$/.test(page) || Number(page) < 1) return problem(422, "validation_error", [{ field: "page", code: "invalid", message: "Invalid page." }]);
  if (!/^\d+$/.test(size) || Number(size) < 1 || Number(size) > 100) {
    return problem(422, "validation_error", [{ field: "page_size", code: "invalid", message: "Invalid page size." }]);
  }
  return { page: Number(page), pageSize: Number(size) };
}

/** One shared visitor for MSW (a browser tab or a test); reset between tests. */
const SID = "msw";
let store: MockStore;
let checkoutSettings: MockCheckoutSettings;
let checkout: ReturnType<typeof createCheckoutMock>;

/** Fresh basket, sign-in, address and order state (Vitest's setup calls this after every test). */
export function resetMockStore(): MockStore {
  store = createMockStore({ products, mealKits, deliveryZones });
  const { allow_pay_now, allow_pay_on_delivery, payment_hold_minutes, free_delivery_threshold_kes } = storeSettings;
  checkoutSettings = { allow_pay_now, allow_pay_on_delivery, payment_hold_minutes, free_delivery_threshold_kes };
  checkout = createCheckoutMock(store.checkoutDeps(checkoutSettings));
  return store;
}
resetMockStore();

/** The current store, for tests that change prices or stock. */
export function mockStore(): MockStore {
  return store;
}

/** The checkout mock and its settings, for tests (fill a slot, close a zone, switch a payment option off). */
export function mockCheckout() {
  return { checkout, settings: checkoutSettings };
}

function reply({ status, body, headers }: MockResponse) {
  if (status === 204) return new HttpResponse(null, { status, headers: { ...headers, ...mockHeaders } });
  return HttpResponse.json(body as object, { status, headers: { ...headers, ...mockHeaders } });
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function csrfMissing(request: Request) {
  return request.headers.get("X-CSRFToken") ? null : problem(403, "csrf_failed");
}

export const handlers = [
  // Django sets the CSRF cookie on this response (F-6).
  http.get("*/_allauth/browser/v1/config", () =>
    HttpResponse.json({ status: 200, data: {} }, { headers: { ...mockHeaders, "Set-Cookie": "csrftoken=mock-csrf-token; Path=/; SameSite=Lax" } }),
  ),
  http.get("*/_allauth/browser/v1/auth/session", () => reply(store.session(SID))),
  http.delete("*/_allauth/browser/v1/auth/session", ({ request }) => csrfMissing(request) ?? reply(store.signOut(SID))),
  http.post("*/_allauth/browser/v1/auth/code/request", async ({ request }) =>
    csrfMissing(request) ?? reply(store.requestCode(SID, await readJson(request), request.headers.get("X-Turnstile-Token"))),
  ),
  http.post("*/_allauth/browser/v1/auth/code/confirm", async ({ request }) => csrfMissing(request) ?? reply(store.confirmCode(SID, await readJson(request)))),

  http.get("*/api/v1/basket", () => reply(store.getBasket(SID))),
  http.post("*/api/v1/basket/lines", async ({ request }) => csrfMissing(request) ?? reply(store.addLine(SID, await readJson(request)))),
  http.patch("*/api/v1/basket/lines/:lineId", async ({ request, params }) =>
    csrfMissing(request) ?? reply(store.updateLine(SID, String(params.lineId), await readJson(request))),
  ),
  http.delete("*/api/v1/basket/lines/:lineId", ({ request, params }) => csrfMissing(request) ?? reply(store.removeLine(SID, String(params.lineId)))),
  http.put("*/api/v1/basket/zone", async ({ request }) => csrfMissing(request) ?? reply(store.setZone(SID, await readJson(request)))),
  http.post("*/api/v1/basket/review", ({ request }) => csrfMissing(request) ?? reply(store.review(SID))),

  // Checkout (contract v0.4.0, C-1…C-9): signed-in customers only; writes need the CSRF header.
  http.get("*/api/v1/addresses", () => reply(checkout.listAddresses(SID))),
  http.post("*/api/v1/addresses", async ({ request }) => csrfMissing(request) ?? reply(checkout.createAddress(SID, await readJson(request)))),
  http.patch("*/api/v1/addresses/:id", async ({ request, params }) =>
    csrfMissing(request) ?? reply(checkout.updateAddress(SID, String(params.id), await readJson(request))),
  ),
  http.delete("*/api/v1/addresses/:id", ({ request, params }) => csrfMissing(request) ?? reply(checkout.deleteAddress(SID, String(params.id)))),
  http.post("*/api/v1/delivery/quote", async ({ request }) => csrfMissing(request) ?? reply(checkout.quote(SID, await readJson(request)))),
  http.get("*/api/v1/delivery/slots", ({ request }) => reply(checkout.slots(SID, new URL(request.url).searchParams.get("zone")))),
  http.post("*/api/v1/orders", async ({ request }) =>
    csrfMissing(request) ?? reply(checkout.placeOrder(SID, request.headers.get("Idempotency-Key"), await readJson(request))),
  ),
  http.get("*/api/v1/orders", ({ request }) => {
    const paging = readPaging(new URL(request.url), 24);
    if (paging instanceof Response) return paging;
    return reply(checkout.listOrders(SID, paging.page, paging.pageSize));
  }),
  http.get("*/api/v1/orders/:reference", ({ params }) => reply(checkout.getOrder(SID, String(params.reference)))),
  http.post("*/api/v1/orders/:reference/payments", async ({ request, params }) =>
    csrfMissing(request) ?? reply(checkout.submitPayment(SID, String(params.reference), request.headers.get("Idempotency-Key"), await readJson(request))),
  ),

  http.get("*/api/v1/health", () => HttpResponse.json<Health>(healthy, { headers: mockHeaders })),

  http.get("*/api/v1/categories", () => HttpResponse.json(categories, { headers: mockHeaders })),

  http.get("*/api/v1/delivery-zones", () => HttpResponse.json(deliveryZones, { headers: mockHeaders })),

  http.get("*/api/v1/store-settings", () => HttpResponse.json({ ...storeSettings, ...checkoutSettings }, { headers: mockHeaders })),

  http.get("*/api/v1/products/:slug", ({ params }) => {
    const slug = String(params.slug);
    if (slug === "fail-503") return problem(503, "service_unavailable");
    const detail = productDetail(slug);
    return detail ? HttpResponse.json(detail, { headers: mockHeaders }) : problem(404, "not_found");
  }),
  http.get("*/api/v1/products", ({ request }) => {
    const url = new URL(request.url);
    const q = url.searchParams.get("q");
    if (q !== null && (Array.from(q.trim()).length < 2 || Array.from(q).length > 100)) {
      return problem(422, "validation_error", [{ field: "q", code: "invalid", message: "Search terms are 2 to 100 characters." }]);
    }
    const ordering = url.searchParams.get("ordering");
    if (ordering !== null && !["featured", "price", "-price", "name"].includes(ordering)) {
      return problem(422, "validation_error", [{ field: "ordering", code: "invalid", message: "Unknown ordering." }]);
    }
    const paging = readPaging(url, 24);
    if (paging instanceof Response) return paging;
    const list = filterProducts({ q, category: url.searchParams.get("category"), ordering });
    if (paging.page > 1 && (paging.page - 1) * paging.pageSize >= list.length) return problem(404, "not_found");
    return HttpResponse.json(paginate(list, paging.page, paging.pageSize, "/api/v1/products"), { headers: mockHeaders });
  }),

  http.get("*/api/v1/meal-kits", ({ request }) => {
    const paging = readPaging(new URL(request.url), 12);
    if (paging instanceof Response) return paging;
    if (paging.page > 1 && (paging.page - 1) * paging.pageSize >= mealKits.length) return problem(404, "not_found");
    return HttpResponse.json(paginate(mealKits, paging.page, paging.pageSize, "/api/v1/meal-kits"), { headers: mockHeaders });
  }),
];

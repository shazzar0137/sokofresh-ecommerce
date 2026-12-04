import { http, HttpResponse } from "msw/http";

import type { components } from "@/api/schema";

import { categories, deliveryZones, filterProducts, mealKits, paginate, storeSettings } from "./fixtures/catalogue";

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

export const handlers = [
  http.get("*/api/v1/health", () => HttpResponse.json<Health>(healthy, { headers: mockHeaders })),

  http.get("*/api/v1/categories", () => HttpResponse.json(categories, { headers: mockHeaders })),

  http.get("*/api/v1/delivery-zones", () => HttpResponse.json(deliveryZones, { headers: mockHeaders })),

  http.get("*/api/v1/store-settings", () => HttpResponse.json(storeSettings, { headers: mockHeaders })),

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

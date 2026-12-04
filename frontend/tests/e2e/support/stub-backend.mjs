// Stand-in for Django used by the Playwright tests. Never used outside tests.
//
// - The public catalogue endpoints answer with the shared, schema-typed test
//   data (src/mocks/fixtures/catalogue.ts, loaded by Node's type stripping),
//   following the backend's documented rules (CONTRACTS.md F-16, F-17).
// - Two search terms trigger failures, so error states can be tested end to
//   end: q=fail-503 → 503 with Retry-After, q=fail-network → connection reset.
// - q=slow… answers after 1.5 s, so loading states can be seen (review QA-9).
// - Any other path echoes what the Next.js rewrite forwarded and sets a CSRF
//   cookie like Django does (rewrite tests, review QA-6).
import { createServer } from "node:http";

import {
  categories,
  deliveryZones,
  filterProducts,
  mealKits,
  paginate,
  storeSettings,
} from "../../../src/mocks/fixtures/catalogue.ts";

const port = Number(process.env.STUB_BACKEND_PORT ?? 8765);

function json(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": status >= 400 ? "application/problem+json" : "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function problem(res, status, code, headers = {}) {
  json(res, status, { type: "about:blank", title: "Stub problem", status, detail: "Stub problem response.", code, errors: [] }, headers);
}

function paging(url, defaultSize) {
  const page = url.searchParams.get("page") ?? "1";
  const size = url.searchParams.get("page_size") ?? String(defaultSize);
  if (!/^\d+$/.test(page) || Number(page) < 1 || !/^\d+$/.test(size) || Number(size) < 1 || Number(size) > 100) return null;
  return { page: Number(page), pageSize: Number(size) };
}

function catalogue(req, res, url) {
  if (req.method !== "GET") return false;
  switch (url.pathname) {
    case "/api/v1/categories":
      json(res, 200, categories);
      return true;
    case "/api/v1/delivery-zones":
      json(res, 200, deliveryZones);
      return true;
    case "/api/v1/store-settings":
      json(res, 200, storeSettings);
      return true;
    case "/api/v1/products": {
      const q = url.searchParams.get("q");
      if (q === "fail-503") {
        problem(res, 503, "service_unavailable", { "Retry-After": "5" });
        return true;
      }
      if (q === "fail-network") {
        req.socket.destroy();
        return true;
      }
      if (q?.startsWith("slow")) {
        setTimeout(() => json(res, 200, paginate([], 1, 24, "/api/v1/products")), 1500);
        return true;
      }
      if (q !== null && (q.trim().length < 2 || q.length > 100)) {
        problem(res, 422, "validation_error");
        return true;
      }
      const p = paging(url, 24);
      if (!p) {
        problem(res, 422, "validation_error");
        return true;
      }
      const list = filterProducts({ q, category: url.searchParams.get("category"), ordering: url.searchParams.get("ordering") });
      if (p.page > 1 && (p.page - 1) * p.pageSize >= list.length) {
        problem(res, 404, "not_found");
        return true;
      }
      json(res, 200, paginate(list, p.page, p.pageSize, "/api/v1/products"), { "Cache-Control": "public, max-age=30" });
      return true;
    }
    case "/api/v1/meal-kits": {
      const p = paging(url, 12);
      if (!p) {
        problem(res, 422, "validation_error");
        return true;
      }
      if (p.page > 1 && (p.page - 1) * p.pageSize >= mealKits.length) {
        problem(res, 404, "not_found");
        return true;
      }
      json(res, 200, paginate(mealKits, p.page, p.pageSize, "/api/v1/meal-kits"));
      return true;
    }
    default:
      return false;
  }
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://stub.local");
  if (catalogue(req, res, url)) return;
  const body = JSON.stringify({
    stub: true,
    method: req.method,
    path: req.url,
    cookie: req.headers.cookie ?? null,
    csrf: req.headers["x-csrftoken"] ?? null,
    forwardedHost: req.headers["x-forwarded-host"] ?? null,
  });
  res.writeHead(200, {
    "Content-Type": "application/json",
    "Set-Cookie": "csrftoken=stub-token; Path=/; SameSite=Lax",
  });
  res.end(body);
}).listen(port, "127.0.0.1", () => console.log(`stub backend on ${port}`));

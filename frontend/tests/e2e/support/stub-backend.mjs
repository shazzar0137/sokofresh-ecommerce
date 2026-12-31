// Stand-in for Django used by the Playwright tests. Never used outside tests.
//
// - The public catalogue endpoints answer with the shared, schema-typed test
//   data (src/mocks/fixtures/catalogue.ts, loaded by Node's type stripping),
//   following the backend's documented rules (CONTRACTS.md F-16, F-17).
// - Two search terms trigger failures, so error states can be tested end to
//   end: q=fail-503 → 503 with Retry-After, q=fail-network → connection reset.
// - q=slow… answers after 1.5 s, so loading states can be seen (review QA-9).
// - Phase 5: the basket and allauth sign-in run on the shared mock store
//   (src/mocks/fixtures/store.ts), one session per `sessionid` cookie (HttpOnly,
//   like Django's), with Django's CSRF rule on writes (cookie = X-CSRFToken).
//   The SMS code is MOCK_SMS_CODE; Turnstile tokens other than "fail" pass.
// - Any other path echoes what the Next.js rewrite forwarded and sets a CSRF
//   cookie like Django does (rewrite tests, review QA-6).
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

import {
  categories,
  deliveryZones,
  filterProducts,
  mealKits,
  paginate,
  storeSettings,
  productDetail,
  products,
} from "../../../src/mocks/fixtures/catalogue.ts";
import { createCheckoutMock } from "../../../src/mocks/fixtures/checkout.ts";
import { createMockStore } from "../../../src/mocks/fixtures/store.ts";

const store = createMockStore({ products, mealKits, deliveryZones });
const checkoutSettings = {
  allow_pay_now: storeSettings.allow_pay_now,
  allow_pay_on_delivery: storeSettings.allow_pay_on_delivery,
  payment_hold_minutes: storeSettings.payment_hold_minutes,
  free_delivery_threshold_kes: storeSettings.free_delivery_threshold_kes,
};
// Orders don't use up stock here: browser tests run in parallel against this one
// stub and repeat, so the shared 20-item stock would run out (stock rules are
// covered by the MSW contract tests, which do reserve it).
const checkout = createCheckoutMock(store.checkoutDeps(checkoutSettings, { reserveStock: false }));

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
  const productSlug = /^\/api\/v1\/products\/([^/]+)$/.exec(url.pathname)?.[1];
  if (productSlug !== undefined) {
    if (productSlug === "fail-503") {
      problem(res, 503, "service_unavailable", { "Retry-After": "5" });
      return true;
    }
    const detail = productDetail(decodeURIComponent(productSlug));
    if (detail) json(res, 200, detail, { "Cache-Control": "public, max-age=30" });
    else problem(res, 404, "not_found");
    return true;
  }
  switch (url.pathname) {
    case "/api/v1/categories":
      json(res, 200, categories);
      return true;
    case "/api/v1/delivery-zones":
      json(res, 200, deliveryZones);
      return true;
    case "/api/v1/store-settings":
      json(res, 200, { ...storeSettings, ...checkoutSettings });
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

function cookies(req) {
  return Object.fromEntries((req.headers.cookie ?? "").split(";").map((c) => c.trim().split("=")).filter(([k]) => k));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

const SHOP_PATHS = /^\/(api\/v1\/(basket|addresses|delivery\/(quote|slots)|orders)|_allauth\/browser\/v1\/(auth|config))/;

async function shop(req, res, url) {
  if (!SHOP_PATHS.test(url.pathname)) return false;
  const jar = cookies(req);
  const setCookies = [];
  let sid = jar.sessionid;
  if (!sid) {
    sid = randomUUID();
    setCookies.push(`sessionid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  }
  if (!jar.csrftoken) setCookies.push(`csrftoken=${randomUUID().replaceAll("-", "")}; Path=/; SameSite=Lax`);
  const send = ({ status, body, headers = {} }) => {
    res.writeHead(status, { "Content-Type": "application/json", ...headers, ...(setCookies.length ? { "Set-Cookie": setCookies } : {}) });
    res.end(status === 204 ? undefined : JSON.stringify(body));
  };
  if (url.pathname === "/_allauth/browser/v1/config") {
    send({ status: 200, body: { status: 200, data: {} } });
    return true;
  }
  const write = req.method !== "GET" && req.method !== "HEAD";
  if (write && (!jar.csrftoken || req.headers["x-csrftoken"] !== jar.csrftoken)) {
    send({ status: 403, body: { type: "about:blank", title: "Security token missing or invalid", status: 403, detail: "CSRF token missing or incorrect.", code: "csrf_failed", errors: [] }, headers: { "Content-Type": "application/problem+json" } });
    return true;
  }
  const body = write ? await readBody(req) : null;
  const rotate = () => {
    const next = randomUUID();
    store.moveSession(sid, next);
    setCookies.push(`sessionid=${next}; Path=/; HttpOnly; SameSite=Lax`, `csrftoken=${randomUUID().replaceAll("-", "")}; Path=/; SameSite=Lax`);
  };
  const line = url.pathname.match(/^\/api\/v1\/basket\/lines\/([^/]+)$/)?.[1];
  const addressId = url.pathname.match(/^\/api\/v1\/addresses\/([^/]+)$/)?.[1];
  const reference = url.pathname.match(/^\/api\/v1\/orders\/([^/]+)$/)?.[1];
  const paying = url.pathname.match(/^\/api\/v1\/orders\/([^/]+)\/payments$/)?.[1];
  const path = line ? "/api/v1/basket/lines/:id" : addressId ? "/api/v1/addresses/:id" : reference ? "/api/v1/orders/:reference" : paying ? "/api/v1/orders/:reference/payments" : url.pathname;
  const route = `${req.method} ${path}`;
  switch (route) {
    // Checkout (contract v0.4.0, C-1…C-9)
    case "GET /api/v1/addresses": return send(checkout.listAddresses(sid)), true;
    case "POST /api/v1/addresses": return send(checkout.createAddress(sid, body)), true;
    case "PATCH /api/v1/addresses/:id": return send(checkout.updateAddress(sid, decodeURIComponent(addressId), body)), true;
    case "DELETE /api/v1/addresses/:id": return send(checkout.deleteAddress(sid, decodeURIComponent(addressId))), true;
    case "POST /api/v1/delivery/quote": return send(checkout.quote(sid, body)), true;
    case "GET /api/v1/delivery/slots": return send(checkout.slots(sid, url.searchParams.get("zone"))), true;
    case "POST /api/v1/orders": return send(checkout.placeOrder(sid, req.headers["idempotency-key"] ?? null, body)), true;
    case "GET /api/v1/orders": {
      const p = paging(url, 24);
      if (!p) return problem(res, 422, "validation_error"), true;
      return send(checkout.listOrders(sid, p.page, p.pageSize)), true;
    }
    case "GET /api/v1/orders/:reference": return send(checkout.getOrder(sid, decodeURIComponent(reference))), true;
    // P-1 (contract v0.5.0)
    case "POST /api/v1/orders/:reference/payments": return send(checkout.submitPayment(sid, decodeURIComponent(paying), req.headers["idempotency-key"] ?? null, body)), true;
    case "GET /api/v1/basket": return send(store.getBasket(sid)), true;
    case "POST /api/v1/basket/lines": return send(store.addLine(sid, body)), true;
    case "PATCH /api/v1/basket/lines/:id": return send(store.updateLine(sid, line, body)), true;
    case "DELETE /api/v1/basket/lines/:id": return send(store.removeLine(sid, line)), true;
    case "PUT /api/v1/basket/zone": return send(store.setZone(sid, body)), true;
    case "POST /api/v1/basket/review": return send(store.review(sid)), true;
    case "GET /_allauth/browser/v1/auth/session": return send(store.session(sid)), true;
    case "DELETE /_allauth/browser/v1/auth/session": {
      const answer = store.signOut(sid);
      rotate(); // Django flushes the session at sign-out
      return send(answer), true;
    }
    case "POST /_allauth/browser/v1/auth/code/request": return send(store.requestCode(sid, body, req.headers["x-turnstile-token"] ?? null)), true;
    case "POST /_allauth/browser/v1/auth/code/confirm": {
      const answer = store.confirmCode(sid, body);
      // Django rotates the CSRF token and the session key at sign-in (review QA-3):
      // the frontend must read the new token before its next write.
      if (answer.status === 200) rotate();
      return send(answer), true;
    }
    default:
      return false;
  }
}

/**
 * Test-only hook, never part of the API: plays a staff decision in Django admin
 * (contract v0.5.0 outcomes) so browser tests can follow a payment. This stub only
 * runs in browser tests.
 */
const DECISIONS = new Set(["found", "not_found", "wrong_amount", "refund_sent", "cancel"]);
async function stubHooks(req, res, url) {
  const ref = url.pathname.match(/^\/__stub\/orders\/([^/]+)\/decide$/)?.[1];
  if (!ref || req.method !== "POST") return false;
  const input = await readBody(req);
  if (!DECISIONS.has(input?.decision)) return json(res, 400, { error: "unknown decision" }), true;
  checkout.checkoutHooks.decidePayment(decodeURIComponent(ref), input.decision);
  res.writeHead(204);
  res.end();
  return true;
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://stub.local");
  if (await stubHooks(req, res, url)) return;
  if (catalogue(req, res, url)) return;
  if (await shop(req, res, url)) return;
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

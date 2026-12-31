// Measures "first-view scripts" exactly as agreed for the JavaScript budget
// (docs/PHASE_6_PLAN.md §7, owner decision D-091 Q-1, Option B):
//
//   every same-origin script the browser downloads for a page WITHOUT any
//   interaction, from navigation until the network has been idle for 3 s, at a
//   360 px wide viewport. Chunks loaded after the load event or when the browser
//   is idle still count. Next.js prefetches are excluded (reported if seen).
//   Only chunks loaded on interaction (click, focus, typing) do not count; this
//   script never interacts with the page.
//
// Sizes: raw bytes, and each file compressed on its own with Brotli quality 11
// (the counted figure), plus gzip-9 and Brotli-5 for reference.
// 1 kB = 1000 bytes (the unit of the plan's baseline and of the 170 kB ceiling);
// figures are rounded to 0.1 kB.
//
// Usage: measureFirstView(baseUrl, paths) from check-production-build.mjs, or
//   node scripts/measure-first-view.mjs http://localhost:3999 / /shop
// Needs Playwright's Chromium (PLAYWRIGHT_CHROMIUM_EXECUTABLE may point to
// another Chrome).
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

export const IDLE_MS = 3000;
/** A page that never goes idle (streaming, polling) fails loudly instead of hanging CI. */
export const PAGE_LIMIT_MS = 60_000;
export const VIEWPORT = { width: 360, height: 800 };
const kb = (bytes) => Math.round(bytes / 100) / 10;
/** Two decimals, for a figure compared with the ceiling (170,040 bytes is not "170.0 kB"). */
export const kb2 = (bytes) => (bytes / 1000).toFixed(2);

export function compressedSizes(body) {
  const brotli = (quality) =>
    brotliCompressSync(body, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: quality,
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
      },
    }).length;
  return {
    raw: body.length,
    gzip9: gzipSync(body, { level: 9 }).length,
    brotli11: brotli(11),
    brotli5: brotli(5),
  };
}

function isPrefetch(request) {
  const h = request.headers();
  return (
    h["next-router-prefetch"] !== undefined ||
    h["purpose"] === "prefetch" ||
    h["sec-purpose"]?.includes("prefetch")
  );
}

/** Loads one page with no interaction and returns its first-view scripts. */
async function measurePage(browser, baseUrl, path, cookie) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    serviceWorkers: "block",
  });
  // A signed-in view (checkout): the `cookie` option (check-production-build signs in a
  // made-up customer on the stub), or MEASURE_COOKIE="sessionid=…" for a local measurement.
  const cookies = cookie ?? process.env.MEASURE_COOKIE;
  if (cookies) {
    await context.addCookies(
      cookies.split(";").map((pair) => {
        const [name, ...value] = pair.trim().split("=");
        return { name, value: value.join("="), url: new URL(baseUrl).origin };
      }),
    );
  }
  const page = await context.newPage();
  const origin = new URL(baseUrl).origin;
  const crossOriginScripts = [];
  const scripts = new Map(); // url → { body, afterLoad }
  const prefetches = [];
  let inFlight = 0;
  let lastActivity = Date.now();
  let loaded = false;
  const pending = [];

  page.on("request", (request) => {
    inFlight += 1;
    lastActivity = Date.now();
    // Reported whatever their type (App Router prefetches are fetch requests);
    // chunks they pull in arrive as ordinary script requests and are counted.
    if (new URL(request.url()).origin === origin && isPrefetch(request))
      prefetches.push(request.url());
  });
  const settle = () => {
    inFlight = Math.max(0, inFlight - 1);
    lastActivity = Date.now();
  };
  page.on("requestfailed", (request) => {
    settle();
    const url = new URL(request.url());
    if (request.resourceType() === "script" && url.origin !== origin) crossOriginScripts.push(`${url.origin}${url.pathname} (did not load)`);
  });
  page.on("requestfinished", (request) => {
    settle();
    if (request.resourceType() !== "script" || isPrefetch(request)) return;
    const url = new URL(request.url());
    if (url.origin !== origin) {
      crossOriginScripts.push(url.origin + url.pathname); // reported, not counted (Turnstile, Google Maps)
      return;
    }
    const afterLoad = loaded;
    pending.push(
      request.response().then(async (response) => {
        if (response && !scripts.has(url.href)) {
          scripts.set(url.href, { body: await response.body(), afterLoad });
        }
      }),
    );
  });
  page.on("load", () => {
    loaded = true;
  });

  const started = Date.now();
  const response = await page.goto(new URL(path, baseUrl).href, {
    waitUntil: "load",
  });
  const html = response ? await response.text() : "";
  // Network idle for IDLE_MS: no request in flight and none started or finished.
  while (inFlight > 0 || Date.now() - lastActivity < IDLE_MS) {
    if (Date.now() - started > PAGE_LIMIT_MS) {
      await context.close();
      throw new Error(
        `${path}: the network did not go idle within ${PAGE_LIMIT_MS / 1000} s`,
      );
    }
    await page.waitForTimeout(100);
  }
  await Promise.all(pending);
  // What the page showed once idle (checkout: which address view was measured). Read only.
  const newAddressForm = (await page.getByRole("form", { name: "New delivery address" }).count()) > 0;
  const savedAddressList = (await page.getByRole("button", { name: "Deliver to this address" }).count()) > 0;
  const payPanel = (await page.getByRole("heading", { name: "Pay with M-Pesa" }).count()) > 0;
  const payOnDelivery = (await page.getByText("Pay when your order arrives").count()) > 0;
  await context.close();

  const files = [...scripts.entries()].map(([url, { body, afterLoad }]) => ({
    file: new URL(url).pathname,
    afterLoad,
    ...compressedSizes(body),
  }));
  const sum = (list, key) => list.reduce((n, f) => n + f[key], 0);
  const beforeLoadFiles = files.filter((f) => !f.afterLoad);
  return {
    path,
    status: response?.status() ?? 0,
    /** Product or kit Add buttons in the HTML: the page rendered its real list, not an error state. */
    addButtons: (html.match(/data-item-slug=/g) ?? []).length,
    newAddressForm,
    savedAddressList,
    payPanel,
    payOnDelivery,
    files: files.length,
    raw: sum(files, "raw"),
    gzip9: sum(files, "gzip9"),
    brotli11: sum(files, "brotli11"),
    brotli5: sum(files, "brotli5"),
    beforeLoad: {
      files: beforeLoadFiles.length,
      brotli11: sum(beforeLoadFiles, "brotli11"),
    },
    afterLoad: {
      files: files.length - beforeLoadFiles.length,
      brotli11: sum(files, "brotli11") - sum(beforeLoadFiles, "brotli11"),
    },
    prefetches,
    crossOriginScripts,
    detail: files.sort((a, b) => b.brotli11 - a.brotli11),
  };
}

/**
 * `paths` are page paths, or { path, label, cookie } for a signed-in view
 * (the label tells apart two views of the same path).
 */
export async function measureFirstView(baseUrl, paths) {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  try {
    const results = [];
    for (const entry of paths) {
      const { path, label, cookie } = typeof entry === "string" ? { path: entry } : entry;
      const result = await measurePage(browser, baseUrl, path, cookie);
      results.push(label ? { ...result, label } : result);
    }
    return results;
  } finally {
    await browser.close();
  }
}

export function formatRow(r) {
  return (
    `${r.label ?? r.path}: ${r.files} files, raw ${kb(r.raw)} kB, gzip-9 ${kb(r.gzip9)} kB, ` +
    `Brotli-11 ${kb(r.brotli11)} kB (before load ${r.beforeLoad.files} files ${kb(r.beforeLoad.brotli11)} kB, ` +
    `after load ${r.afterLoad.files} files ${kb(r.afterLoad.brotli11)} kB), Brotli-5 ${kb(r.brotli5)} kB` +
    (r.prefetches.length ? `; ${r.prefetches.length} prefetches excluded` : "") +
    (r.crossOriginScripts.length ? `; other-origin scripts not counted: ${[...new Set(r.crossOriginScripts)].join(", ")}` : "")
  );
}
export { kb };

if (import.meta.url === `file://${process.argv[1]}`) {
  const [baseUrl, ...paths] = process.argv.slice(2);
  const results = await measureFirstView(baseUrl, paths.length ? paths : ["/"]);
  for (const r of results) {
    console.log(formatRow(r));
    if (process.env.DETAIL)
      for (const f of r.detail)
        console.log(
          `   ${f.afterLoad ? "after " : "before"} ${kb(f.brotli11).toFixed(1).padStart(6)} kB  ${f.file}`,
        );
  }
}

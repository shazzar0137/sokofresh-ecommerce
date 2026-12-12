import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { cacheLife } from "next/cache";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LoadedHero } from "@/components/home/hero";
import { LoadedMealKits } from "@/components/home/home-meal-kits";
import { LoadedHomeProducts } from "@/components/home/home-products";
import { LoadedFooter } from "@/components/layout/site-footer-with-data";
import { LoadedHeader } from "@/components/layout/site-header-with-data";
import { MealKitResults } from "@/features/catalogue/meal-kit-results";
import { fetchProducts, fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";
import { ShopResults } from "@/features/catalogue/shop-results";
import { categories, deliveryZones, products, storeSettings, visibleProductNames } from "@/mocks/fixtures/catalogue";
import { server } from "@/mocks/node";

import { renderWithQuery } from "../support/render";

/**
 * Server Components rendered with MSW standing in for Django at the backend
 * origin (http://127.0.0.1:8000 in tests). The "use cache" directive is
 * inert outside Next.js, so every call reaches MSW.
 */
const BACKEND = "http://127.0.0.1:8000";
/** The results summary ("6 products …"): one of several status regions (each Add button has one). */
const summary = () => screen.getAllByRole("status").find((el) => /\bproducts?\b/.test(el.textContent ?? ""))!;
const sp = (params: Record<string, string> = {}) => Promise.resolve(params);
const problem = (status: number, code: string, headers: Record<string, string> = {}) =>
  HttpResponse.json(
    { type: "about:blank", title: "x", status, detail: "x", code, errors: [] },
    { status, headers: { "Content-Type": "application/problem+json", ...headers } },
  );

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("catalogue-api + load", () => {
  it("calls the backend origin directly with the typed query", async () => {
    let seen = "";
    server.use(
      http.get(`${BACKEND}/api/v1/products`, ({ request }) => {
        seen = request.url;
        return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
      }),
    );
    const result = await fetchProducts({ q: "sukuma", page_size: 24 });
    expect(result.ok).toBe(true);
    expect(new URL(seen).searchParams.get("q")).toBe("sukuma");
    expect(new URL(seen).origin).toBe(BACKEND);
  });

  it("returns a failure as a plain value (status, code, Retry-After) and load() turns it into an ApiError", async () => {
    server.use(http.get(`${BACKEND}/api/v1/store-settings`, () => problem(503, "service_unavailable", { "Retry-After": "30" })));
    const raw = await fetchStoreSettings();
    expect(raw).toEqual({ ok: false, error: expect.objectContaining({ status: 503, code: "service_unavailable", retryAfterSeconds: 30 }) });
    expect(JSON.parse(JSON.stringify(raw))).toEqual(raw); // serialisable: safe to cache
    const loaded = await load(fetchStoreSettings);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.error).toMatchObject({ name: "ApiError", status: 503, code: "service_unavailable" });
    // The log line has status and code only (no URLs or bodies).
    expect(consoleError).toHaveBeenCalledWith("[catalogue] request failed: 503 service_unavailable");
  });

  it("a network failure becomes network_error", async () => {
    server.use(http.get(`${BACKEND}/api/v1/store-settings`, () => HttpResponse.error()));
    const loaded = await load(fetchStoreSettings);
    expect(!loaded.ok && loaded.error.code).toBe("network_error");
  });

  it("load() never throws, even if a fetcher does", async () => {
    const loaded = await load(() => Promise.reject(new Error("boom")));
    expect(!loaded.ok && loaded.error.code).toBe("network_error");
  });
});

describe("cache policy (F-9, review ARC-2)", () => {
  it("shares a success for 30 s and keeps a failure for about a second only", async () => {
    const spy = vi.mocked(cacheLife);
    spy.mockClear();
    await fetchStoreSettings();
    expect(spy).toHaveBeenLastCalledWith({ stale: 30, revalidate: 30, expire: 300 });
    server.use(http.get(`${BACKEND}/api/v1/store-settings`, () => problem(503, "service_unavailable")));
    await fetchStoreSettings();
    expect(spy).toHaveBeenLastCalledWith({ stale: 0, revalidate: 1, expire: 1 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("every cached fetcher applies the policy", async () => {
    const spy = vi.mocked(cacheLife);
    spy.mockClear();
    const { fetchCategories, fetchDeliveryZones, fetchMealKits } = await import("@/features/catalogue/server/catalogue-api");
    await Promise.all([fetchProducts({}), fetchCategories(), fetchMealKits({}), fetchDeliveryZones(), fetchStoreSettings()]);
    expect(spy).toHaveBeenCalledTimes(5);
    for (const call of spy.mock.calls) expect(call[0]).toEqual({ stale: 30, revalidate: 30, expire: 300 });
  });
});

describe("ShopResults (FE-03..FE-06)", () => {
  it("lists the API's products, leaving out the one with an invalid price", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp() }));
    const list = screen.getByRole("list", { name: "Products" });
    expect(within(list).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(visibleProductNames);
    expect(screen.queryByText("Tilapia 1kg")).not.toBeInTheDocument();
    // The total is the server's count (review §18): stable across pages; the
    // page notes the item it could not show instead.
    expect(summary()).toHaveTextContent(`${products.length} products`);
    expect(screen.getByText("Some products on this page can’t be shown right now.")).toBeInTheDocument();
  });

  it("the total stays the server's count on every page, even when a page drops invalid records (review §18)", async () => {
    const valid = products.filter((p) => p.name_en !== "Tilapia 1kg");
    const invalid = products.find((p) => p.name_en === "Tilapia 1kg")!;
    const pages: Record<string, unknown[]> = {
      "1": [valid[0]!, invalid, valid[1]!], // one record the mapper drops
      "2": [valid[2]!, valid[3]!], // none dropped
    };
    server.use(
      http.get(`${BACKEND}/api/v1/products`, ({ request }) => {
        const page = new URL(request.url).searchParams.get("page") ?? "1";
        return HttpResponse.json({ count: 30, next: null, previous: null, results: pages[page] ?? [] });
      }),
    );
    const first = renderWithQuery(await ShopResults({ searchParams: sp() }));
    expect(summary()).toHaveTextContent("30 products");
    expect(screen.getByText("Some products on this page can’t be shown right now.")).toBeInTheDocument();
    first.unmount();
    renderWithQuery(await ShopResults({ searchParams: sp({ page: "2" }) }));
    expect(summary()).toHaveTextContent("30 products");
    expect(screen.queryByText("Some products on this page can’t be shown right now.")).not.toBeInTheDocument();
  });

  it("searches in Swahili and English through the API", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ q: "nyanya" }) }));
    expect(screen.getByRole("list", { name: "Search results for nyanya" })).toHaveTextContent("Tomatoes 1kg");
    expect(summary()).toHaveTextContent("1 product for “nyanya”");
  });

  it("marks the Swahili category name in the summary (A11Y-5)", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ category: "matunda" }) }));
    expect(within(summary()).getByText("Matunda")).toHaveAttribute("lang", "sw");
  });

  it("filters by the category in the address, marking the tab", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ category: "matunda" }) }));
    expect(screen.getByRole("link", { name: "Matunda (Fruit)" })).toHaveAttribute("aria-current", "page");
    expect(summary()).toHaveTextContent("2 products in Matunda");
    expect(screen.getByRole("link", { name: "Mboga (Vegetables)" })).toHaveAttribute("href", "/shop?category=mboga");
  });

  it("sends the sort order and keeps search and category in the sort links", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ q: "ma", category: "matunda", ordering: "-price" }) }));
    const sort = screen.getByRole("navigation", { name: "Sort products" });
    expect(within(sort).getByRole("link", { name: "Price: high to low" })).toHaveAttribute("aria-current", "true");
    expect(within(sort).getByRole("link", { name: "Name A–Z" })).toHaveAttribute("href", "/shop?q=ma&category=matunda&ordering=name");
  });

  it("does not search with one letter: shows a hint and all products", async () => {
    let sentQ: string | null = "unset";
    server.use(
      http.get(`${BACKEND}/api/v1/products`, ({ request }) => {
        sentQ = new URL(request.url).searchParams.get("q");
        return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
      }),
    );
    renderWithQuery(await ShopResults({ searchParams: sp({ q: "m" }) }));
    expect(sentQ).toBeNull();
    expect(screen.getByText(/Type at least 2 letters to search/)).toBeInTheDocument();
  });

  it("no results: suggestions and a way back", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ q: "zzzz" }) }));
    expect(screen.getByRole("heading", { name: "No products match “zzzz”" })).toBeInTheDocument();
    // The next step is the shop's own categories from the API, not fixed words (INT-7).
    const first = within(screen.getByRole("list", { name: "Categories" })).getAllByRole("link")[0]!;
    expect(first).toHaveAttribute("href", `/shop?category=${categories[0]!.slug}`);
    expect(first.querySelector('[lang="sw"]')).toHaveTextContent(categories[0]!.name_sw);
    expect(screen.getByRole("link", { name: "Clear search" })).toHaveAttribute("href", "/shop");
  });

  it("an unknown category says so, without asking the products API (SEC-1)", async () => {
    let productCalls = 0;
    server.events.on("request:start", ({ request }) => {
      if (new URL(request.url).pathname === "/api/v1/products") productCalls += 1;
    });
    renderWithQuery(await ShopResults({ searchParams: sp({ category: "spaceships", q: "anything" }) }));
    server.events.removeAllListeners();
    expect(screen.getByRole("heading", { name: "We couldn’t find that category" })).toBeInTheDocument();
    expect(productCalls).toBe(0);
  });

  it("a page whose items were all dropped keeps its page links (ARC-5)", async () => {
    server.use(
      http.get(`${BACKEND}/api/v1/products`, () =>
        HttpResponse.json({ count: 30, next: null, previous: "/api/v1/products?page=1", results: [{ ...products[5]! }] }),
      ),
    );
    renderWithQuery(await ShopResults({ searchParams: sp({ page: "2" }) }));
    expect(screen.getByText("The products on this page can’t be shown right now.")).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Previous page" })).toHaveAttribute("href", "/shop");
  });

  it("a page past the end (404) offers the first page", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ page: "9", q: "ma" }) }));
    expect(screen.getByRole("heading", { name: "That page doesn’t exist" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the first page" })).toHaveAttribute("href", "/shop?q=ma");
  });

  it("paginates with links that keep the filters", async () => {
    server.use(
      http.get(`${BACKEND}/api/v1/products`, () =>
        HttpResponse.json({ count: 50, next: "/api/v1/products?page=3", previous: "/api/v1/products?page=1", results: products.slice(0, 2) }),
      ),
    );
    renderWithQuery(await ShopResults({ searchParams: sp({ category: "mboga", page: "2" }) }));
    const pages = screen.getByRole("navigation", { name: "Pages" });
    expect(pages).toHaveTextContent("Page 2 of 3");
    expect(within(pages).getByRole("link", { name: "Previous page" })).toHaveAttribute("href", "/shop?category=mboga");
    expect(within(pages).getByRole("link", { name: "Next page" })).toHaveAttribute("href", "/shop?category=mboga&page=3");
  });

  it("API down: a friendly error with a retry link, never raw details", async () => {
    server.use(http.get(`${BACKEND}/api/v1/products`, () => problem(503, "service_unavailable", { "Retry-After": "5" })));
    renderWithQuery(await ShopResults({ searchParams: sp({ q: "sukuma" }) }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t load the products");
    expect(alert).toHaveTextContent("SokoFresh is briefly unavailable");
    expect(within(alert).getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/shop?q=sukuma");
  });

  it("categories down: products still show, without tabs", async () => {
    server.use(http.get(`${BACKEND}/api/v1/categories`, () => problem(500, "server_error")));
    renderWithQuery(await ShopResults({ searchParams: sp() }));
    expect(screen.queryByRole("navigation", { name: "Product categories" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Products" })).toBeInTheDocument();
  });

  it("renders a search term as text, not HTML", async () => {
    renderWithQuery(await ShopResults({ searchParams: sp({ q: '<img src=x onerror="alert(1)">' }) }));
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent('No products match “<img src=x onerror="alert(1)">”');
  });
});

describe("MealKitResults", () => {
  it("lists kits", async () => {
    renderWithQuery(await MealKitResults({ searchParams: sp() }));
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Ugali na sukuma", "Fruit bowl"]);
  });
  it("a page whose kits were all dropped keeps its page links (ARC-5)", async () => {
    const { mealKits } = await import("@/mocks/fixtures/catalogue");
    server.use(
      http.get(`${BACKEND}/api/v1/meal-kits`, () =>
        HttpResponse.json({ count: 20, next: null, previous: "/api/v1/meal-kits?page=1", results: [{ ...mealKits[0]!, price_kes: 0 }] }),
      ),
    );
    renderWithQuery(await MealKitResults({ searchParams: sp({ page: "2" }) }));
    expect(screen.getByText("The meal kits on this page can’t be shown right now.")).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Previous page" })).toHaveAttribute("href", "/meal-kits");
  });

  it("past the end: first-page link", async () => {
    renderWithQuery(await MealKitResults({ searchParams: sp({ page: "4" }) }));
    expect(screen.getByRole("link", { name: "Go to the first page" })).toHaveAttribute("href", "/meal-kits");
  });
  it("empty and error states", async () => {
    server.use(http.get(`${BACKEND}/api/v1/meal-kits`, () => HttpResponse.json({ count: 0, next: null, previous: null, results: [] })));
    const { unmount } = renderWithQuery(await MealKitResults({ searchParams: sp() }));
    expect(screen.getByRole("heading", { name: "No meal kits today" })).toBeInTheDocument();
    unmount();
    server.use(http.get(`${BACKEND}/api/v1/meal-kits`, () => problem(429, "rate_limited", { "Retry-After": "10" })));
    renderWithQuery(await MealKitResults({ searchParams: sp() }));
    expect(screen.getByRole("alert")).toHaveTextContent("Too many attempts");
  });
});

describe("Home sections with data", () => {
  it("hero: staff heading streams into the same h1 (no fallback swap)", async () => {
    server.use(http.get(`${BACKEND}/api/v1/store-settings`, () => HttpResponse.json({ ...storeSettings, hero_subheading: "Sub" })));
    const { HeroText } = await import("@/components/home/hero");
    expect(await HeroText({ field: "subheading" })).toBe("Sub");
    expect(await HeroText({ field: "heading" })).toBe("Picked at dawn. At your gate by evening.");
  });

  it("hero: design copy by default, staff copy when set; zones in the picker", async () => {
    const { unmount } = renderWithQuery(await LoadedHero());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Picked at dawn. At your gate by evening.");
    expect(screen.getByRole("button", { name: /Choose your area/ })).toBeInTheDocument();
    unmount();
    server.use(http.get(`${BACKEND}/api/v1/store-settings`, () => HttpResponse.json({ ...storeSettings, hero_heading: "Fresh today" })));
    renderWithQuery(await LoadedHero());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Fresh today");
  });

  it("hero: zones down still lets people shop", async () => {
    server.use(http.get(`${BACKEND}/api/v1/delivery-zones`, () => problem(503, "service_unavailable")));
    renderWithQuery(await LoadedHero());
    expect(screen.getByText(/couldn't load delivery areas/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start shopping" })).toHaveAttribute("href", "/shop");
  });

  it("products: tabs link to the filtered shop; error state when the API fails", async () => {
    const { unmount } = renderWithQuery(await LoadedHomeProducts());
    expect(screen.getByRole("link", { name: "Unga (Flour and grains)" })).toHaveAttribute("href", "/shop?category=unga");
    expect(screen.getByRole("list", { name: "Featured products" })).toBeInTheDocument();
    unmount();
    server.use(http.get(`${BACKEND}/api/v1/products`, () => problem(500, "server_error")));
    renderWithQuery(await LoadedHomeProducts());
    expect(screen.getByRole("alert")).toHaveTextContent("Products are unavailable");
  });

  it("meal kits: grid, empty and error", async () => {
    const { unmount } = renderWithQuery(await LoadedMealKits());
    expect(screen.getByRole("list", { name: "Meal kits" })).toBeInTheDocument();
    unmount();
    server.use(http.get(`${BACKEND}/api/v1/meal-kits`, () => HttpResponse.error()));
    renderWithQuery(await LoadedMealKits());
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't reach SokoFresh");
  });

  it("header: announcements from settings, zone picker, staff notice", async () => {
    server.use(http.get(`${BACKEND}/api/v1/store-settings`, () => HttpResponse.json({ ...storeSettings, announcement: "Closed on Madaraka Day" })));
    renderWithQuery(await LoadedHeader());
    expect(within(screen.getByRole("list", { name: "Store announcements" })).getAllByRole("listitem").map((li) => li.textContent?.replace(/\u00a0/g, " "))).toEqual([
      "Free delivery from KES 1,500",
      "Pay on delivery with M-Pesa",
    ]);
    expect(screen.getByRole("note")).toHaveTextContent("Closed on Madaraka Day");
    expect(screen.getByRole("button", { name: /Delivery area/ })).toBeInTheDocument();
  });

  it("header: the demo-data notice comes with the header, under the store's top bar (UX-2, PERF-2)", async () => {
    server.use(http.get(`${BACKEND}/api/v1/delivery-zones`, () => HttpResponse.json([{ ...deliveryZones[0]!, is_demo: true }])));
    renderWithQuery(await LoadedHeader());
    const banner = screen.getByRole("banner");
    const bar = within(banner).getByRole("list", { name: "Store announcements" });
    const demo = within(banner).getByText("Demo data: prices, stock and fees are samples.");
    expect(bar.compareDocumentPosition(demo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("header: API down keeps logo, search and basket", async () => {
    server.use(
      http.get(`${BACKEND}/api/v1/store-settings`, () => HttpResponse.error()),
      http.get(`${BACKEND}/api/v1/delivery-zones`, () => HttpResponse.error()),
    );
    renderWithQuery(await LoadedHeader());
    expect(screen.queryByRole("list", { name: "Store announcements" })).not.toBeInTheDocument();
    expect(screen.getByText("Delivery areas are unavailable right now.")).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
    // The live basket button (Phase 5) opens the slide-over basket after hydration.
    // A plain link first, then the live button once its code has loaded (D-072).
    expect(await screen.findByRole("button", { name: /^Basket/ })).toBeInTheDocument();
  });

  it("footer: contacts from settings", async () => {
    renderWithQuery(await LoadedFooter());
    const contacts = screen.getByRole("list", { name: "Contact us" });
    expect(within(contacts).getByRole("link", { name: "+254711000001" })).toHaveAttribute("href", "https://wa.me/254711000001");
    expect(within(contacts).getByRole("link", { name: "help@example.test" })).toHaveAttribute("href", "mailto:help@example.test");
  });

  it("no demo notice for real records (F-15)", async () => {
    renderWithQuery(await LoadedHeader());
    expect(document.querySelector("[data-demo-banner]")).toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";

import type { components } from "@/api/schema";
import {
  mapCategory,
  mapImage,
  mapMealKit,
  mapProduct,
  mapProducts,
  mapStock,
  mapStoreSettings,
  mapZone,
  mapZones,
  text,
} from "@/features/catalogue/mappers";
import { deliveryZones, mealKits, products, storeSettings } from "@/mocks/fixtures/catalogue";

type Product = components["schemas"]["ProductSummary"];
const ORIGINS = ["https://media.example.test"];
const options = { allowedImageOrigins: ORIGINS };
const sukuma = products[0] as Product;

function product(overrides: Partial<Product>): Product {
  return { ...sukuma, ...overrides };
}

describe("mapProduct: prices (F-11, FE-09)", () => {
  it("keeps the backend's price, old price and discount as they are", () => {
    expect(mapProduct(sukuma, options)).toMatchObject({ price: 30, wasPrice: 50, discountPercent: 40 });
  });

  it.each([
    ["negative", -1],
    ["zero", 0],
    ["fractional", 29.5],
    ["NaN", Number.NaN],
    ["huge", Number.MAX_SAFE_INTEGER + 2],
    ["a string", "30" as unknown as number],
  ])("drops a product whose price is %s, and says why", (_label, price) => {
    const onDrop = vi.fn();
    expect(mapProduct(product({ price_kes: price }), { ...options, onDrop })).toBeNull();
    expect(onDrop).toHaveBeenCalledWith("product", "sukuma-wiki", "invalid price");
  });

  it("drops a product with no English name", () => {
    expect(mapProduct(product({ name_en: "   " }), options)).toBeNull();
  });

  it.each([
    ["equal to the price", 30],
    ["lower than the price", 20],
    ["invalid", -50],
  ])("hides an old price %s, and its discount with it", (_label, compareAt) => {
    expect(mapProduct(product({ compare_at_price_kes: compareAt, discount_percent: 10 }), options)).toMatchObject({
      wasPrice: null,
      discountPercent: null,
    });
  });

  it.each([0, 100, 150, -5, 12.5])("hides an out-of-range discount (%s) but keeps a valid old price", (discount) => {
    expect(mapProduct(product({ discount_percent: discount }), options)).toMatchObject({ wasPrice: 50, discountPercent: null });
  });

  it("leaves invalid products out of a list and keeps the rest in order", () => {
    expect(mapProducts(products, options).map((p) => p.slug)).toEqual([
      "sukuma-wiki",
      "tomatoes-1kg",
      "mangoes-4",
      "ripe-bananas",
      "fresh-milk-1l",
    ]);
  });
});

describe("mapStock (F-10: by status, never by number alone)", () => {
  it.each([
    [{ status: "in_stock", quantity_left: null }, { status: "in_stock", quantityLeft: null }],
    [{ status: "in_stock", quantity_left: 0 }, { status: "in_stock", quantityLeft: null }],
    [{ status: "low", quantity_left: 9 }, { status: "low", quantityLeft: 9 }],
    [{ status: "low", quantity_left: null }, { status: "low", quantityLeft: null }],
    [{ status: "low", quantity_left: 0 }, { status: "low", quantityLeft: null }],
    [{ status: "low", quantity_left: -3 }, { status: "low", quantityLeft: null }],
    [{ status: "out_of_stock", quantity_left: null }, { status: "out_of_stock", quantityLeft: null }],
  ] as const)("%j → %j", (stock, expected) => {
    expect(mapStock(stock as Product["stock"])).toEqual(expected);
  });

  it("treats an unknown or missing status as out of stock (never offer what we can't confirm)", () => {
    expect(mapStock({ status: "maybe" } as unknown as Product["stock"]).status).toBe("out_of_stock");
    expect(mapStock(undefined).status).toBe("out_of_stock");
  });
});

describe("mapProduct: text, tone and images", () => {
  it("shows the Swahili name only when it differs from the English one (F-12)", () => {
    expect(mapProduct(product({ name_sw: "Sukuma" }), options)?.localName).toBe("Sukuma");
    expect(mapProduct(product({ name_sw: "sukuma wiki BUNCH" }), options)?.localName).toBeNull();
    expect(mapProduct(product({ name_sw: null }), options)?.localName).toBeNull();
    expect(mapProduct(product({ name_sw: "  " }), options)?.localName).toBeNull();
  });

  it("uses the backend's tile tone, else a default for the category (F-13)", () => {
    expect(mapProduct(product({ tile_tone: "lilac" }), options)?.tone).toBe("lilac");
    expect(mapProduct(product({ tile_tone: null }), options)?.tone).toBe("green");
    expect(mapProduct(product({ tile_tone: "neon" as never, category: { slug: "new", name_en: "New", name_sw: "Mpya" } }), options)?.tone).toBe("rice");
  });

  it("keeps an image only from an allowed origin (F-14, SSRF protection)", () => {
    const ok = { url: "https://media.example.test/p/1.webp", alt_text: "A bunch of sukuma", width: 800, height: 600 };
    expect(mapImage(ok, ORIGINS)).toEqual({ url: ok.url, alt: "A bunch of sukuma", width: 800, height: 600 });
    expect(mapImage({ ...ok, url: "https://evil.example/p.webp" }, ORIGINS)).toBeNull();
    expect(mapImage({ ...ok, url: "javascript:alert(1)" }, ORIGINS)).toBeNull();
    expect(mapImage({ ...ok, url: "https://user:pw@media.example.test/p.webp" }, ORIGINS)).toBeNull();
    expect(mapImage({ ...ok, url: "/relative.webp" }, ORIGINS)).toBeNull();
    expect(mapImage(null, ORIGINS)).toBeNull();
  });

  it("treats blank alt text as decorative and bad sizes as unknown", () => {
    expect(mapImage({ url: "https://media.example.test/a.png", alt_text: "  ", width: 0, height: null }, ORIGINS)).toEqual({
      url: "https://media.example.test/a.png",
      alt: "",
      width: null,
      height: null,
    });
  });
});

describe("mapMealKit (F-11, F-19)", () => {
  const [ugali, fruitBowl] = mealKits;

  it("keeps the kit price and the backend's saving", () => {
    expect(mapMealKit(ugali!, options)).toMatchObject({ price: 360, separateTotal: 400, saving: 40, isAvailable: true });
  });

  it("shows no comparison without a positive saving from the backend (never invented)", () => {
    expect(mapMealKit(fruitBowl!, options)).toMatchObject({ separateTotal: null, saving: null });
    expect(mapMealKit({ ...ugali!, saving_kes: 0 }, options)).toMatchObject({ separateTotal: null, saving: null });
    expect(mapMealKit({ ...ugali!, separate_total_kes: 300 }, options)).toMatchObject({ separateTotal: null, saving: null });
  });

  it("is unavailable when the backend says so or any item is sold out", () => {
    const kit = mapMealKit(fruitBowl!, options);
    expect(kit?.isAvailable).toBe(false);
    expect(kit?.items.find((i) => !i.isAvailable)?.name).toBe("Ripe bananas");
    expect(mapMealKit({ ...ugali!, is_available: true, items: [{ ...ugali!.items[0]!, is_available: false }] }, options)?.isAvailable).toBe(false);
    // F-19: the backend's kit flag decides, even when every item looks available (integration review QA-7).
    expect(mapMealKit({ ...ugali!, is_available: false, items: ugali!.items.map((i) => ({ ...i, is_available: true })) }, options)?.isAvailable).toBe(false);
  });

  it("drops a kit with an invalid price", () => {
    expect(mapMealKit({ ...ugali!, price_kes: 0 }, options)).toBeNull();
  });

  it("keeps quantities; a bad quantity makes the kit unavailable (contents unclear, ARC-4)", () => {
    const onDrop = vi.fn();
    const kit = mapMealKit({ ...ugali!, items: [{ ...ugali!.items[1]!, quantity: -2 }] }, { ...options, onDrop });
    expect(kit).toMatchObject({ isAvailable: false, items: [{ quantity: 1 }] });
    expect(onDrop).toHaveBeenCalledWith("meal-kit", "ugali-na-sukuma", "unclear contents: kit marked unavailable");
    expect(mapMealKit(ugali!, options)?.items[1]?.quantity).toBe(3);
  });

  it("a kit with an unreadable or no item cannot be added (ARC-4)", () => {
    const nameless = { ...ugali!.items[0]!, product: { ...ugali!.items[0]!.product, name_en: "  " } };
    expect(mapMealKit({ ...ugali!, items: [nameless, ugali!.items[1]!] }, options)).toMatchObject({ isAvailable: false });
    expect(mapMealKit({ ...ugali!, items: [] }, options)).toMatchObject({ isAvailable: false });
  });
});

describe("mapZone (A-12)", () => {
  const [kilimani, ruaka, kitengela] = deliveryZones;

  it("gives a fast zone its ETA range, fee and threshold", () => {
    expect(mapZone(kilimani!)).toMatchObject({ mode: "fast", eta: { min: 45, max: 75 }, fee: 150, freeDeliveryThreshold: 1500 });
  });

  it("never gives a slot zone minutes, even if the API sent some", () => {
    expect(mapZone({ ...ruaka!, eta_min_minutes: 30, eta_max_minutes: 60 })?.eta).toBeNull();
  });

  it("drops a zone with an unknown mode or county, and says why (ARC-4)", () => {
    const onDrop = vi.fn();
    const zones = mapZones(
      [kilimani!, { ...ruaka!, mode: "drone" as never }, { ...kitengela!, county: "mombasa" as never }],
      { onDrop },
    );
    expect(zones.map((z) => z.slug)).toEqual(["kilimani"]);
    expect(onDrop).toHaveBeenCalledTimes(2);
    expect(onDrop).toHaveBeenCalledWith("delivery-zone", "ruaka", "unknown mode or county");
  });

  it("drops inconsistent ETAs and invalid fees", () => {
    expect(mapZone({ ...kilimani!, eta_min_minutes: 90, eta_max_minutes: 45 })?.eta).toBeNull();
    expect(mapZone({ ...kilimani!, eta_min_minutes: 0 })?.eta).toBeNull();
    expect(mapZone({ ...kilimani!, fee_kes: -10 })?.fee).toBeNull();
    expect(mapZone(kitengela!)).toMatchObject({ fee: 0, coverage: null });
  });
});

describe("store settings and categories", () => {
  it("maps settings, with blank text as null", () => {
    expect(mapStoreSettings({ ...storeSettings, tagline: "  ", announcement: "Closed on Monday" })).toMatchObject({
      tagline: null,
      announcement: "Closed on Monday",
      freeDeliveryThreshold: 1500,
      allowPayOnDelivery: true,
      paymentHoldMinutes: 30,
    });
    // C-10: 10–120 minutes; anything else falls back to the default 30.
    for (const [value, expected] of [[45, 45], [10, 10], [120, 120], [9, 30], [121, 30], [30.5, 30]] as const) {
      expect(mapStoreSettings({ ...storeSettings, payment_hold_minutes: value }).paymentHoldMinutes).toBe(expected);
    }
    expect(mapStoreSettings({ ...storeSettings, free_delivery_threshold_kes: 0, store_name: "" })).toMatchObject({
      freeDeliveryThreshold: null,
      storeName: "SokoFresh",
    });
  });

  it("a free-delivery threshold of 0 or less means none (QA-10)", () => {
    expect(mapZone({ ...deliveryZones[0]!, free_delivery_threshold_kes: 0 })?.freeDeliveryThreshold).toBeNull();
    expect(mapStoreSettings({ ...storeSettings, free_delivery_threshold_kes: -5 }).freeDeliveryThreshold).toBeNull();
  });

  it("drops a nameless category", () => {
    expect(mapCategory({ slug: "x", name_en: "", name_sw: "" })).toBeNull();
    expect(mapCategory({ slug: "mboga", name_en: "Vegetables", name_sw: "" })).toEqual({ slug: "mboga", name: "Vegetables", localName: "Vegetables" });
  });

  it("text() trims and nulls", () => {
    expect([text(null), text(undefined), text(""), text("  a ")]).toEqual([null, null, null, "a"]);
  });
});

describe("Phase 5 carry-overs (integration review)", () => {
  it("INT-3: a photo from an address outside the allow-list is dropped and reported", () => {
    const drops: string[] = [];
    const product = { ...products[0]!, image: { url: "https://evil.example/p.jpg", alt_text: "x", width: 10, height: 10 } };
    const model = mapProduct(product, { allowedImageOrigins: ["https://media.example.test"], onDrop: (_k, slug, reason) => drops.push(`${slug}: ${reason}`) });
    expect(model?.image).toBeNull();
    expect(drops).toEqual([`${product.slug}: image address not allowed: photo not shown`]);
  });

  it("A11Y-4/API-9: a kit's Swahili name is kept for display", () => {
    const kit = mapMealKit({ ...mealKits[0]!, name_sw: "Ugali na sukuma wiki" }, { allowedImageOrigins: [] });
    expect(kit?.localName).toBe("Ugali na sukuma wiki");
  });
});

/**
 * Catalogue test data, shared by the MSW handlers (Vitest, `npm run dev`
 * with mocking) and the Playwright stub backend (tests/e2e/support).
 *
 * Validated against the generated contract: every record uses `satisfies`
 * with the schema type, so a missing or renamed field, a wrong enum value or
 * an unexpected extra field is a type error (`npm run typecheck`, CI). This
 * is the "MSW responses validated against the API schema" check (review QA-15).
 *
 * Plain TypeScript with a type-only import, so Node can load it directly
 * (type stripping) from the stub backend. All values are invented test data.
 */
import type { components } from "../../api/schema";

type S = components["schemas"];

const VEG = { slug: "mboga", name_en: "Vegetables", name_sw: "Mboga" } satisfies S["Category"];
const FRUIT = { slug: "matunda", name_en: "Fruit", name_sw: "Matunda" } satisfies S["Category"];
const DAIRY = { slug: "maziwa-mayai", name_en: "Milk and eggs", name_sw: "Maziwa & Mayai" } satisfies S["Category"];
const FISH = { slug: "nyama-samaki", name_en: "Meat and fish", name_sw: "Nyama & Samaki" } satisfies S["Category"];

export const categories = [VEG, FRUIT, { slug: "unga", name_en: "Flour and grains", name_sw: "Unga" }, DAIRY, FISH] satisfies S["Category"][];

const base = {
  source: null,
  image: null,
  is_demo: false,
} as const;

export const products = [
  {
    ...base,
    slug: "sukuma-wiki",
    name_en: "Sukuma wiki bunch",
    name_sw: "Sukuma",
    unit_label: "bunch",
    origin_label: "Kinangop",
    price_kes: 30,
    compare_at_price_kes: 50,
    discount_percent: 40,
    category: VEG,
    stock: { status: "in_stock", quantity_left: null },
    tile_tone: "green",
  },
  {
    ...base,
    slug: "tomatoes-1kg",
    name_en: "Tomatoes 1kg",
    name_sw: "Nyanya",
    unit_label: "1kg",
    origin_label: "Kirinyaga",
    price_kes: 120,
    compare_at_price_kes: 150,
    discount_percent: 20,
    category: VEG,
    stock: { status: "low", quantity_left: 9 },
    tile_tone: "rose",
  },
  {
    ...base,
    slug: "mangoes-4",
    name_en: "Mangoes, 4 pieces",
    name_sw: "Maembe",
    unit_label: "4 pieces",
    origin_label: "Kitui",
    price_kes: 160,
    compare_at_price_kes: null,
    discount_percent: null,
    category: FRUIT,
    stock: { status: "low", quantity_left: null },
    tile_tone: null,
  },
  {
    ...base,
    slug: "ripe-bananas",
    name_en: "Ripe bananas",
    name_sw: "Ndizi",
    unit_label: "bunch of 6",
    origin_label: "Kisii",
    price_kes: 90,
    compare_at_price_kes: null,
    discount_percent: null,
    category: FRUIT,
    stock: { status: "out_of_stock", quantity_left: null },
    tile_tone: "lemon",
  },
  {
    ...base,
    // The only fixture with a photo, on the allowed test media host (F-14, review QA-2).
    image: { url: "https://media.example.test/products/fresh-milk-1l.webp", alt_text: "A one-litre bottle of fresh milk", width: 800, height: 800 },
    slug: "fresh-milk-1l",
    name_en: "Fresh milk 1L",
    name_sw: null,
    unit_label: "1 litre",
    origin_label: null,
    price_kes: 70,
    compare_at_price_kes: 60, // Lower than the price: must not be shown as a "was" price.
    discount_percent: 5,
    category: DAIRY,
    stock: { status: "in_stock", quantity_left: null },
    tile_tone: "sky",
  },
  {
    ...base,
    slug: "tilapia-1kg",
    name_en: "Tilapia 1kg",
    name_sw: "Samaki",
    unit_label: "1kg",
    origin_label: "Lake Victoria",
    price_kes: -650, // Invalid: the mapper must leave this product out.
    compare_at_price_kes: null,
    discount_percent: null,
    category: FISH,
    stock: { status: "in_stock", quantity_left: null },
    tile_tone: "lake",
  },
] satisfies S["ProductSummary"][];

/** Products a visitor can actually see (the invalid one is dropped by the mapper). */
export const visibleProductNames = ["Sukuma wiki bunch", "Tomatoes 1kg", "Mangoes, 4 pieces", "Ripe bananas", "Fresh milk 1L"];

export const mealKits = [
  {
    slug: "ugali-na-sukuma",
    name_en: "Ugali na sukuma",
    name_sw: null,
    description_en: "Everything for ugali and sukuma.",
    description_sw: null,
    price_kes: 360,
    separate_total_kes: 400,
    saving_kes: 40,
    is_available: true,
    image: null,
    tile_tone: "green",
    items: [
      { product: { slug: "maize-flour-2kg", name_en: "Maize flour 2kg", name_sw: "Unga wa ugali", unit_label: "2kg", price_kes: 190 }, quantity: 1, is_available: true },
      { product: { slug: "sukuma-wiki", name_en: "Sukuma wiki bunch", name_sw: "Sukuma", unit_label: "bunch", price_kes: 30 }, quantity: 3, is_available: true },
    ],
    is_demo: false,
  },
  {
    slug: "fruit-bowl",
    name_en: "Fruit bowl",
    name_sw: null,
    description_en: null,
    description_sw: null,
    price_kes: 250,
    separate_total_kes: 250,
    saving_kes: null,
    is_available: false,
    image: null,
    tile_tone: null,
    items: [
      { product: { slug: "mangoes-4", name_en: "Mangoes, 4 pieces", name_sw: "Maembe", unit_label: "4 pieces", price_kes: 160 }, quantity: 1, is_available: true },
      { product: { slug: "ripe-bananas", name_en: "Ripe bananas", name_sw: "Ndizi", unit_label: "bunch of 6", price_kes: 90 }, quantity: 1, is_available: false },
    ],
    is_demo: false,
  },
] satisfies S["MealKit"][];

export const deliveryZones = [
  {
    slug: "kilimani",
    name: "Kilimani",
    county: "nairobi",
    coverage_description: "Kilimani, Kileleshwa, Lavington",
    mode: "fast",
    fee_kes: 150,
    free_delivery_threshold_kes: 1500,
    eta_min_minutes: 45,
    eta_max_minutes: 75,
    is_demo: false,
  },
  {
    slug: "ruaka",
    name: "Ruaka",
    county: "kiambu",
    coverage_description: "Ruaka, Banana, Ndenderu",
    mode: "slots",
    fee_kes: 250,
    // The effective threshold: the zone list returns the store default when a
    // zone has none of its own (F-18), so a paid zone shows 1500 here.
    free_delivery_threshold_kes: 1500,
    eta_min_minutes: null,
    eta_max_minutes: null,
    is_demo: false,
  },
  {
    slug: "kitengela",
    name: "Kitengela",
    county: "kajiado",
    coverage_description: null,
    mode: "slots",
    fee_kes: 0,
    free_delivery_threshold_kes: null,
    eta_min_minutes: null,
    eta_max_minutes: null,
    is_demo: false,
  },
] satisfies S["DeliveryZone"][];

export const storeSettings = {
  store_name: "SokoFresh",
  tagline: null,
  support_phone: "+254711000000",
  whatsapp_phone: "+254711000001",
  support_email: "help@example.test",
  opening_hours: "Open daily 6am to 9pm",
  announcement: null,
  hero_heading: null,
  hero_subheading: null,
  free_delivery_threshold_kes: 1500,
  allow_pay_now: true,
  allow_pay_on_delivery: true,
  payment_hold_minutes: 30,
  // Contract v0.3.1 (FB-2), added by the backend session so the types still match;
  // the frontend decides how to use it.
  has_demo_data: false,
} satisfies S["StoreSettings"];

export function paginate<T>(items: readonly T[], page: number, pageSize: number, path: string) {
  const start = (page - 1) * pageSize;
  const results = items.slice(start, start + pageSize);
  const link = (p: number) => `${path}?page=${p}&page_size=${pageSize}`;
  return {
    count: items.length,
    next: start + pageSize < items.length ? link(page + 1) : null,
    previous: page > 1 ? link(page - 1) : null,
    results,
  };
}

/**
 * A tiny stand-in for the backend's product search and filters (F-17), good
 * enough for tests: matches English/Swahili product and category names.
 */
/** Extra detail for the product page (D-084); products not listed here get none. */
const PRODUCT_DETAILS: Record<string, Pick<S["ProductDetail"], "description_en" | "description_sw" | "source">> = {
  "sukuma-wiki": {
    description_en: "Young collard greens picked this morning. Wash, chop finely and fry with onion and tomato.",
    description_sw: null,
    source: { slug: "kinangop-greens", name: "Kinangop Greens", kind: "farm", location: "Njabini", county: "Nyandarua", story: "A family farm growing greens on the Kinangop plateau since 2009." },
  },
};

/** `GET /products/{slug}`: a listed product with its detail fields, or undefined (404). */
export function productDetail(slug: string): S["ProductDetail"] | undefined {
  const summary = products.find((p) => p.slug === slug);
  if (!summary) return undefined;
  const extra = PRODUCT_DETAILS[slug] ?? { description_en: null, description_sw: null, source: null };
  return { ...summary, ...extra, images: summary.image ? [summary.image] : [] };
}

export function filterProducts(params: { q?: string | null; category?: string | null; ordering?: string | null }) {
  const q = params.q?.trim().toLowerCase();
  let list: S["ProductSummary"][] = products.filter((p) => !params.category || p.category.slug === params.category);
  if (q) {
    list = list.filter((p) =>
      [p.name_en, p.name_sw ?? "", p.category.name_en, p.category.name_sw].some((f) => f.toLowerCase().includes(q)),
    );
  }
  if (params.ordering === "price") list = [...list].sort((a, b) => a.price_kes - b.price_kes);
  if (params.ordering === "-price") list = [...list].sort((a, b) => b.price_kes - a.price_kes);
  if (params.ordering === "name") list = [...list].sort((a, b) => a.name_en.localeCompare(b.name_en));
  return list;
}

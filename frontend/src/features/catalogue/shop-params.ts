/**
 * The shop page's address is its state (amendment A-1: filters live in the
 * URL, so a filtered list can be shared and survives refresh):
 *
 *   /shop?q=sukuma&category=mboga&ordering=price&page=2
 *
 * Every value is user input. It is checked here against the backend's rules
 * (CONTRACTS.md F-16, F-17) so we never send a request the API would reject,
 * and anything invalid is dropped rather than echoed back.
 */

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;
/** The backend's slug length (catalogue models, `maxLength` in the contract); checked by tests/contract (review ARC-6). */
export const SLUG_MAX_LENGTH = 80;
export const SHOP_PAGE_SIZE = 24;
const MAX_PAGE = 9999;

export const ORDERINGS = ["featured", "price", "-price", "name"] as const;
export type Ordering = (typeof ORDERINGS)[number];

export const ORDERING_LABELS: Record<Ordering, string> = {
  featured: "Featured",
  price: "Price: low to high",
  "-price": "Price: high to low",
  name: "Name A–Z",
};

type RawParam = string | string[] | undefined;
export type RawSearchParams = Record<string, RawParam>;

export interface ShopParams {
  /** Search term sent to the API (2–100 characters), or null. */
  q: string | null;
  /** What the visitor typed, cleaned, even if too short to search (shown back in the box). */
  typed: string | null;
  /** True when the visitor typed 1 character: we show a hint instead of searching. */
  queryTooShort: boolean;
  category: string | null;
  ordering: Ordering;
  page: number;
}

function first(value: RawParam): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Removes control characters (the API rejects NUL) and bidirectional-text
 * controls (a crafted link could make the title and "results for …" text read
 * reversed; review FSEC-2), collapses spaces, trims, limits length.
 */
export function cleanSearchText(value: string | undefined | null): string | null {
  if (!value) return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const limited = Array.from(cleaned).slice(0, SEARCH_MAX_LENGTH).join("").trim();
  return limited || null;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseShopParams(params: RawSearchParams): ShopParams {
  const typed = cleanSearchText(first(params.q));
  const longEnough = typed !== null && Array.from(typed).length >= SEARCH_MIN_LENGTH;

  const rawCategory = first(params.category)?.trim().toLowerCase();
  const category = rawCategory && rawCategory.length <= SLUG_MAX_LENGTH && SLUG.test(rawCategory) ? rawCategory : null;

  const rawOrdering = first(params.ordering);
  const ordering = (ORDERINGS as readonly string[]).includes(rawOrdering ?? "") ? (rawOrdering as Ordering) : "featured";

  const rawPage = first(params.page);
  const pageNumber = rawPage && /^\d{1,4}$/.test(rawPage) ? Number(rawPage) : 1;
  const page = pageNumber >= 1 && pageNumber <= MAX_PAGE ? pageNumber : 1;

  return { q: longEnough ? typed : null, typed, queryTooShort: typed !== null && !longEnough, category, ordering, page };
}

/**
 * Builds a /shop address from the current state plus changes. Defaults are
 * left out so addresses stay short ("/shop?category=mboga", not "…&page=1").
 */
export function shopHref(
  current: Pick<ShopParams, "typed" | "category" | "ordering" | "page">,
  changes: Partial<{ q: string | null; category: string | null; ordering: Ordering; page: number }> = {},
): string {
  const next = {
    q: "q" in changes ? changes.q : current.typed,
    category: "category" in changes ? changes.category : current.category,
    ordering: changes.ordering ?? current.ordering,
    // Any change of filter, search or sort starts again at page 1.
    page: changes.page ?? (Object.keys(changes).length > 0 ? 1 : current.page),
  };
  const query = new URLSearchParams();
  if (next.q) query.set("q", next.q);
  if (next.category) query.set("category", next.category);
  if (next.ordering !== "featured") query.set("ordering", next.ordering);
  if (next.page > 1) query.set("page", String(next.page));
  const qs = query.toString();
  return qs ? `/shop?${qs}` : "/shop";
}

import { mapCategory } from "./mappers";
import { fetchCategories } from "./server/catalogue-api";
import { parseShopParams, type RawSearchParams } from "./shop-params";

/**
 * The shop page's title, from its address: "Shop", "Matunda",
 * "Search: “sukuma”", "Search: “sukuma” in Mboga", plus ", page 2".
 * Category names come from the (30-second cached) categories API; an
 * unknown category is not echoed.
 */
export async function shopTitle(raw: RawSearchParams): Promise<string> {
  const params = parseShopParams(raw);
  let category: string | null = null;
  if (params.category) {
    const result = await fetchCategories();
    category = result.ok ? (result.data.flatMap((c) => mapCategory(c) ?? []).find((c) => c.slug === params.category)?.localName ?? null) : null;
  }
  const base = params.q ? `Search: “${params.q}”${category ? ` in ${category}` : ""}` : (category ?? "Shop");
  return params.page > 1 ? `${base}, page ${params.page}` : base;
}

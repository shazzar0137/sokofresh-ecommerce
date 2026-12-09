import type { BasketLine } from "./basket-query";

/** The API's limit on one item (F-26). */
export const MAX_LINE_QUANTITY = 99;

/**
 * Limits the API reported when it refused "one more" (insufficient_stock /
 * quantity_limit with max_quantity), kept for a minute per line, so the reason
 * stays next to the "+" button instead of only in a passing message (review A11Y-4).
 */
const REMEMBER_MS = 60_000;
const refusedAt = new Map<string, { max: number; exact: boolean; at: number }>();

export function rememberLineLimit(lineId: string, max: number): void {
  refusedAt.set(lineId, { max, exact: true, at: Date.now() });
}

/**
 * "One more" was refused at this quantity without a number (above the
 * low-stock level, D-079): no more than this for now (Stage A re-review SAF-6).
 */
export function rememberLineRefusal(lineId: string, atQuantity: number): void {
  refusedAt.set(lineId, { max: atQuantity, exact: false, at: Date.now() });
}

function rememberedLimit(lineId: string): { max: number; exact: boolean } | null {
  const entry = refusedAt.get(lineId);
  if (!entry) return null;
  if (Date.now() - entry.at > REMEMBER_MS) {
    refusedAt.delete(lineId);
    return null;
  }
  return entry;
}

/**
 * Why one more of this line cannot be added, from what the API reported
 * (F-26, F-28), or null if it may be tried. The API still decides: a press
 * can be refused with `insufficient_stock` when stock fell in the meantime.
 */
export function increaseBlockedReason(line: BasketLine): string | null {
  const unavailable = line.warnings.find((w) => w.code === "unavailable");
  if (unavailable || !line.is_available) {
    return unavailable?.reason === "not_sold" ? "No longer on sale" : "Sold out right now";
  }
  const limited = line.warnings.find((w) => w.code === "limited_stock");
  if (limited && typeof limited.available_quantity === "number" && line.quantity >= limited.available_quantity) {
    return limited.available_quantity === 0 ? "No more available" : `Only ${limited.available_quantity} available`;
  }
  // Limited without a number (above the low-stock level, D-079): no more than now.
  if (limited && limited.available_quantity === null) return "Not enough in stock for more";
  if (line.quantity >= MAX_LINE_QUANTITY) return `Up to ${MAX_LINE_QUANTITY} per item`;
  const refused = rememberedLimit(line.id);
  if (refused !== null && line.quantity >= refused.max) {
    if (!refused.exact) return "Not enough in stock for more";
    return refused.max === 0 ? "None available right now" : `Only ${refused.max} available right now`;
  }
  return null;
}

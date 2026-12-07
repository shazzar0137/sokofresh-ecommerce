import { ApiError, userMessageFor } from "@/api/errors";
import { formatKES } from "@/utils/money";

import type { BasketLine } from "./basket-query";

/** The name to show and announce for a basket line. */
export function lineName(line: BasketLine): string {
  if (line.kind === "meal_kit") return line.meal_kit ? `the ${line.meal_kit.name_en} kit` : "this kit";
  return line.product?.name_en ?? "this item";
}

/** "1 item" / "3 items" */
export function itemCount(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/**
 * Customer wording for a failed basket change. Uses the API's `max_quantity`
 * (F-26) when present, so the customer knows what is possible. The reason
 * comes first and the item name after a colon, so names such as
 * "Mangoes, 4 pieces" read naturally (review UX-10).
 */
export function basketErrorMessage(error: unknown, itemName: string): string {
  if (error instanceof ApiError) {
    if (error.code === "insufficient_stock") {
      if (error.maxQuantity === 0) return `Sold out right now: ${itemName}. Nothing was added.`;
      if (error.maxQuantity !== undefined) {
        return `Only ${error.maxQuantity} can be in your basket right now: ${itemName}. Your basket was not changed.`;
      }
      return `Not enough in stock: ${itemName}. Your basket was not changed.`;
    }
    if (error.code === "quantity_limit") {
      return `Up to ${error.maxQuantity ?? 99} of each item: ${itemName}. Your basket was not changed.`;
    }
    if (error.code === "item_unavailable") return `Not on sale right now: ${itemName}. Nothing was added.`;
    if (error.code === "rate_limited") return "Too many changes at once. Please wait a moment and try again.";
  }
  if (error instanceof ApiError && error.code === "not_found") {
    // Usually removed in another tab (adversarial review ADV-F-3).
    return `${capitalise(itemName)} is no longer in your basket. Your basket now shows what we have.`;
  }
  // A request that timed out or lost its connection may still have reached the
  // server: don't claim nothing changed; the basket is read again (re-review RR-6).
  if (error instanceof ApiError && (error.code === "timeout" || error.code === "network_error")) {
    return `${userMessageFor(error)} We couldn't confirm the change; your basket shows what we have now.`;
  }
  return `${userMessageFor(error)} Your basket was not changed.`;
}

/** " Price changed from KES 30 to KES 40." for a line with that warning, so it is heard too (ADV-F-6). */
export function priceChangeNote(line: BasketLine | undefined): string {
  const warning = line?.warnings.find((w) => w.code === "price_changed");
  if (!warning || warning.previous_price_kes === null || warning.price_kes === null) return "";
  return ` Price changed from ${formatKES(warning.previous_price_kes)} to ${formatKES(warning.price_kes)}.`;
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

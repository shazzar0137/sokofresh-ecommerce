import { ApiError, userMessageFor } from "@/api/errors";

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
 * (F-26) when present, so the customer knows what is possible.
 */
export function basketErrorMessage(error: unknown, itemName: string): string {
  if (error instanceof ApiError) {
    if (error.code === "insufficient_stock") {
      if (error.maxQuantity === 0) return `${capitalise(itemName)} is sold out right now. Nothing was added.`;
      if (error.maxQuantity !== undefined) {
        return `Only ${error.maxQuantity} of ${itemName} can be in your basket right now. Your basket was not changed.`;
      }
      return `There isn't enough of ${itemName} in stock. Your basket was not changed.`;
    }
    if (error.code === "quantity_limit") {
      return `You can have up to ${error.maxQuantity ?? 99} of ${itemName}. Your basket was not changed.`;
    }
    if (error.code === "item_unavailable") return `${capitalise(itemName)} isn't on sale right now. Nothing was added.`;
    if (error.code === "rate_limited") return "Too many changes at once. Please wait a moment and try again.";
  }
  return `${userMessageFor(error)} Your basket was not changed.`;
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

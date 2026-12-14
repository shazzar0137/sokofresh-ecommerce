"use client";

import { useQuery } from "@tanstack/react-query";

import type { components } from "@/api/schema";

/**
 * The visitor's basket, kept on the server (ADR-0011 item 1, CONTRACTS.md
 * F-21 to F-33) and read through TanStack Query under one cache key. There is
 * no browser copy besides this cache: every write returns the whole basket
 * (F-22), which replaces the cached one.
 *
 * Read in the browser only, through the same-origin rewrite (KI-027: no
 * server-rendered basket traffic). The API client is loaded when the query
 * first runs, so this file adds almost nothing to the first page load (KI-018).
 */

export type Basket = components["schemas"]["Basket"];
export type BasketLine = components["schemas"]["BasketLine"];
export type BasketItemKind = BasketLine["kind"];

export const BASKET_QUERY_KEY = ["basket"] as const;

export function useBasket<T = Basket>(select?: (basket: Basket) => T) {
  return useQuery({
    queryKey: BASKET_QUERY_KEY,
    // `select` lets a card follow only its own line, so it re-renders only when
    // that line changes (review FR-11).
    select,
    queryFn: async () => (await import("./basket-api")).getBasket(),
    // Prices and stock change during the day; the basket is refetched when the
    // visitor comes back to the tab, and after 30 s on the next use.
    staleTime: 30_000,
  });
}

/** The basket line for an item, if the item is in the basket. */
export function findLine(basket: Basket | undefined, kind: BasketItemKind, slug: string): BasketLine | undefined {
  return basket?.lines.find((line) =>
    kind === "product" ? line.kind === "product" && line.product?.slug === slug : line.kind === "meal_kit" && line.meal_kit?.slug === slug,
  );
}

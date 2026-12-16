"use client";

import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";

import { BASKET_QUERY_KEY, findLine, type Basket } from "@/features/cart/basket-query";
import { PlainAddButton, type AddButtonProps } from "@/features/cart/plain-add-button";

// If the chunk cannot load (patchy data, or a new deploy while the tab was open),
// the plain button stays: it still adds (review ARC-1).
// The API client is requested together with it (one round trip less, review PERF-3).
const BasketControl = lazy(() => {
  void import("@/features/cart/basket-api").catch(() => undefined);
  return import("@/features/cart/basket-control").catch(() => ({ default: PlainAddButton }));
});

/**
 * The "Add" / "Add whole kit" control, connected to the server basket (F-3).
 *
 * - Its accessible name always includes what is being added
 *   ("Add Tomatoes 1kg to basket"), not just "Add" (review A11Y-3, Phase 3).
 * - Sold out: disabled, says "Sold out" (unless it is already in the basket:
 *   then the stepper lets the customer lower or remove it).
 * - A press waits for the API (busy state); only then is the item shown as
 *   added and announced in the shared message area. A refusal (stock,
 *   limits) is announced with the reason and nothing changes.
 * - Once the item is in the basket the button becomes a − n + stepper, and
 *   keyboard focus moves to its "+" (and back to Add after removing).
 *
 * JS budget (Phase 6 §7, O-13 Option B): the plain button already adds, so the
 * stepper code (basket-control.tsx) loads only when this item is in the basket
 * the header has read, or once it has been added, never just because the page
 * opened. A visitor with an empty basket downloads it only by adding something.
 * The server and hydration render the plain button (reviews PERF-2, ARC-6).
 */
export function AddToBasketButton(props: AddButtonProps) {
  const kind = props.kind === "meal-kit" ? "meal_kit" : "product";
  // Watches the basket the header reads (and each change writes) without
  // fetching it; watching also keeps a just-written basket in the cache.
  const { data: inBasket = false } = useQuery({
    queryKey: BASKET_QUERY_KEY,
    enabled: false,
    select: (basket: Basket) => findLine(basket, kind, props.slug) !== undefined,
  });
  if (!inBasket) return <PlainAddButton {...props} />;
  return (
    <Suspense fallback={<PlainAddButton {...props} />}>
      <BasketControl {...props} />
    </Suspense>
  );
}

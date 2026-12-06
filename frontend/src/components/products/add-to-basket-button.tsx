"use client";

import { lazy, Suspense } from "react";

import { PlainAddButton, type AddButtonProps } from "@/features/cart/plain-add-button";

// If the chunk cannot load (patchy data, or a new deploy while the tab was open),
// the plain button stays: it still adds (review ARC-1).
const BasketControl = lazy(() => import("@/features/cart/basket-control").catch(() => ({ default: PlainAddButton })));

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
 * JS budget (KI-018, D-072): the page's first JavaScript holds only the plain
 * button, which already works; the basket reader and stepper load straight
 * after the page.
 */
export function AddToBasketButton(props: AddButtonProps) {
  return (
    <Suspense fallback={<PlainAddButton {...props} />}>
      <BasketControl {...props} />
    </Suspense>
  );
}

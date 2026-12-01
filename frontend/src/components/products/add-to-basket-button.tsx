"use client";

import { Button } from "@/components/ui/button";
import { BASKET_AVAILABLE } from "@/features/cart/basket-availability";
import { announceBasketUnavailable } from "@/features/cart/basket-notice";

/**
 * The "Add" / "Add whole kit" control.
 *
 * - Its accessible name always includes what is being added
 *   ("Add Tomatoes 1kg to basket"), not just "Add" (review A11Y-3, Phase 3).
 * - Sold out: the button is disabled and says "Sold out".
 * - Until the server basket exists (Phase 5, BASKET_AVAILABLE = false) a
 *   press never reports success: one shared message says nothing was added
 *   (basket-notice.tsx). No temporary browser basket is kept.
 * - `slug` and `kind` identify the item for the Phase 5 basket API (review ARC-8).
 */
export function AddToBasketButton({
  slug,
  kind,
  itemName,
  soldOut = false,
  label = "Add",
  variant = "primary",
  className,
}: {
  slug: string;
  kind: "product" | "meal-kit";
  itemName: string;
  soldOut?: boolean;
  label?: string;
  variant?: "primary" | "light";
  className?: string;
}) {
  if (soldOut) {
    return (
      <Button size="sm" variant={variant} disabled aria-label={`${itemName} is sold out`} className={className}>
        Sold out
      </Button>
    );
  }
  return (
    <Button
      size="sm"
      variant={variant}
      aria-label={`${label} ${itemName} to basket`}
      data-item-kind={kind}
      data-item-slug={slug}
      className={className}
      onClick={() => {
        if (!BASKET_AVAILABLE) announceBasketUnavailable(itemName);
      }}
    >
      {label}
    </Button>
  );
}

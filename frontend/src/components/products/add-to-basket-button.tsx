"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { BASKET_AVAILABLE, BASKET_UNAVAILABLE_MESSAGE } from "@/features/cart/basket-availability";
import { cn } from "@/lib/utils";

/**
 * The "Add" / "Add whole kit" control.
 *
 * - Its accessible name always includes what is being added
 *   ("Add Tomatoes 1kg to basket"), not just "Add" (review A11Y-3).
 * - Sold out: the button is disabled and says "Sold out".
 * - Until the server basket exists (Phase 5, BASKET_AVAILABLE = false) a
 *   press never reports success: it shows, and announces, that nothing was
 *   added. No temporary browser basket is kept.
 */
export function AddToBasketButton({
  itemName,
  soldOut = false,
  label = "Add",
  variant = "primary",
  className,
  noticeClassName,
}: {
  itemName: string;
  soldOut?: boolean;
  label?: string;
  variant?: "primary" | "light";
  className?: string;
  noticeClassName?: string;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const noticeId = useId();

  if (soldOut) {
    return (
      <Button size="sm" variant={variant} disabled aria-label={`${itemName} is sold out`} className={className}>
        Sold out
      </Button>
    );
  }

  return (
    <>
      <Button
        size="sm"
        variant={variant}
        aria-label={`${label} ${itemName} to basket`}
        aria-describedby={notice ? noticeId : undefined}
        className={className}
        onClick={() => {
          if (!BASKET_AVAILABLE) setNotice(BASKET_UNAVAILABLE_MESSAGE);
        }}
      >
        {label}
      </Button>
      {/* Always present, so screen readers announce the message when it appears. */}
      <p id={noticeId} role="status" className={cn("w-full text-caption font-semibold empty:hidden", noticeClassName)}>
        {notice}
      </p>
    </>
  );
}

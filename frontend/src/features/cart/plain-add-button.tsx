"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ignoreKeyRepeat } from "@/utils/key-repeat";

import { itemKey, requestFocus, takeFocus } from "./focus-intent";
import { loadBasketActions, runBasketChange } from "./run-basket-change";

export interface AddButtonProps {
  slug: string;
  kind: "product" | "meal-kit";
  itemName: string;
  soldOut?: boolean;
  label?: string;
  /** Spoken name when "label + item + to basket" reads badly (meal kits, integration review UI-6). */
  accessibleName?: string;
  variant?: "primary" | "light";
  className?: string;
}

/**
 * The Add button itself, without reading the basket: part of the first page
 * load (JS budget, D-072), so it works as soon as the page is interactive.
 * A press waits for the API (busy state) and only then reports success; the
 * change code loads on first intent. The stepper appears when the basket
 * reader (basket-control.tsx) sees the item.
 */
/** Change code and stepper (basket-control.tsx), fetched on the first sign of intent. */
function loadOnIntent() {
  void loadBasketActions().catch(() => undefined);
  void import("./basket-control").catch(() => undefined);
}

export function PlainAddButton({ slug, kind, itemName, soldOut = false, label = "Add", accessibleName, variant = "primary", className }: AddButtonProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const key = itemKey(kind, slug);

  useEffect(() => {
    if (takeFocus(key, "add")) ref.current?.focus();
  }, [key]);

  if (soldOut) {
    return (
      <Button size="sm" variant={variant} disabled aria-label={`${itemName} is sold out`} className={className}>
        Sold out
      </Button>
    );
  }
  return (
    <Button
      ref={ref}
      size="sm"
      variant={variant}
      aria-label={accessibleName ?? `${label} ${itemName} to basket`}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      data-item-kind={kind}
      data-item-slug={slug}
      className={className}
      // The change code and the stepper download on intent (hover, focus, or the
      // touch itself, which has no hover), so the stepper is ready when the API answers.
      onPointerEnter={loadOnIntent}
      onPointerDown={loadOnIntent}
      onFocus={loadOnIntent}
      onKeyDown={ignoreKeyRepeat}
      onClick={async () => {
        if (busy) return;
        setBusy(true);
        try {
          if (await runBasketChange(itemName, (a) => a.addToBasket(queryClient, kind === "meal-kit" ? "meal_kit" : "product", slug, itemName))) {
            requestFocus(key, "increase");
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Adding…" : label}
    </Button>
  );
}

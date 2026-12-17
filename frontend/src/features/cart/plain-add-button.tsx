"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ignoreKeyRepeat } from "@/utils/key-repeat";

import { itemKey, requestFocus, takeFocus } from "./focus-intent";
import { loadStepper } from "./stepper-loader";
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
  /** The item is in the basket and the stepper is still downloading: stay busy (no second add). */
  waiting?: boolean;
  /** Called on the first sign of intent (hover, focus, touch). */
  onIntent?: () => void;
}

/** Change code and stepper (basket-control.tsx), fetched on the first sign of intent. */
function loadOnIntent() {
  void loadBasketActions().catch(() => undefined);
  void loadStepper();
}

/**
 * The Add button itself, without reading the basket: part of the first page
 * load (JS budget, D-072), so it works as soon as the page is interactive.
 * A press waits for the API (busy state) and only then reports success; the
 * change code and the stepper download on intent. The stepper replaces this
 * button once the item is in the basket (add-to-basket-button.tsx).
 */
export function PlainAddButton({
  slug,
  kind,
  itemName,
  soldOut = false,
  label = "Add",
  accessibleName,
  variant = "primary",
  className,
  waiting = false,
  onIntent,
}: AddButtonProps) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const key = itemKey(kind, slug);
  const intent = () => {
    loadOnIntent();
    onIntent?.();
  };

  useEffect(() => {
    if (takeFocus(key, "add")) ref.current?.focus();
  }, [key]);

  if (soldOut) {
    return (
      <Button
        size="sm"
        variant={variant}
        disabled
        aria-label={`${itemName} is sold out`}
        className={className}
      >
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
      aria-disabled={busy || waiting || undefined}
      aria-busy={busy || waiting || undefined}
      data-item-kind={kind}
      data-item-slug={slug}
      className={className}
      // The change code and the stepper download on intent (hover, focus, touch),
      // so they are usually here when the API answers.
      onPointerEnter={intent}
      onPointerDown={intent}
      onFocus={intent}
      onKeyDown={ignoreKeyRepeat}
      onClick={async () => {
        if (busy || waiting) return;
        setBusy(true);
        try {
          if (
            await runBasketChange(itemName, (a) =>
              a.addToBasket(
                queryClient,
                kind === "meal-kit" ? "meal_kit" : "product",
                slug,
                itemName,
              ),
            )
          ) {
            requestFocus(key, "increase");
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy || waiting ? "Adding…" : label}
    </Button>
  );
}

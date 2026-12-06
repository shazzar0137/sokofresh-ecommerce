"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { QuantityStepper } from "@/components/cart/quantity-stepper";

import { findLine, useBasket } from "./basket-query";
import { itemKey, requestFocus, takeFocus } from "./focus-intent";
import { increaseBlockedReason } from "./line-limits";
import { PlainAddButton, type AddButtonProps } from "./plain-add-button";
import { loadBasketActions, runBasketChange, type BasketActions } from "./run-basket-change";

// The change code is fetched while the browser is idle, so the first tap does
// not wait for it (on touch screens the hover prefetch comes too late; PERF-5).
if (typeof window !== "undefined") {
  const preload = () => void loadBasketActions().catch(() => undefined);
  if ("requestIdleCallback" in window) window.requestIdleCallback(preload, { timeout: 4000 });
  else setTimeout(preload, 2000);
}

/**
 * The live part of the Add control, loaded straight after the page rather
 * than with it (JS budget, KI-018, D-072). Reads the basket through TanStack
 * Query: once the item is in the basket it shows the − n + stepper (F-3),
 * otherwise the plain Add button.
 */
export default function BasketControl(props: AddButtonProps) {
  const { data: basket } = useBasket();
  const line = findLine(basket, props.kind === "meal-kit" ? "meal_kit" : "product", props.slug);
  if (!line) return <PlainAddButton {...props} />;
  return <LineStepper {...props} line={line} />;
}

function LineStepper({ line, ...props }: AddButtonProps & { line: NonNullable<ReturnType<typeof findLine>> }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const increaseRef = useRef<HTMLButtonElement>(null);
  const key = itemKey(props.kind, props.slug);

  useEffect(() => {
    if (takeFocus(key, "increase")) increaseRef.current?.focus();
  }, [key]);

  async function act(change: (actions: BasketActions) => Promise<boolean>, removes = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (removes) requestFocus(key, "add");
      const ok = await runBasketChange(props.itemName, change);
      if (!ok && removes) takeFocus(key, "add");
    } finally {
      setBusy(false);
    }
  }

  return (
    <QuantityStepper
      quantity={line.quantity}
      itemName={props.itemName}
      busy={busy}
      increaseBlockedReason={increaseBlockedReason(line)}
      onIncrease={() => void act((a) => a.changeQuantity(queryClient, line, line.quantity + 1))}
      onDecrease={() =>
        void (line.quantity <= 1
          ? act((a) => a.removeFromBasket(queryClient, line), true)
          : act((a) => a.changeQuantity(queryClient, line, line.quantity - 1)))
      }
      tone={props.variant === "light" ? "onDark" : "default"}
      increaseRef={increaseRef}
      className={props.className}
    />
  );
}

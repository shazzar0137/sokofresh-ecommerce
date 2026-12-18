"use client";

import { useQuery } from "@tanstack/react-query";
import { createElement, useEffect, useState } from "react";

import {
  BASKET_QUERY_KEY,
  findLine,
  type Basket,
} from "@/features/cart/basket-query";
import { itemKey, requestFocus } from "@/features/cart/focus-intent";
import {
  PlainAddButton,
  type AddButtonProps,
} from "@/features/cart/plain-add-button";
import { loadedStepper, loadStepper } from "@/features/cart/stepper-loader";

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
 * the header has read, or on intent (hover, focus, touch), never just because
 * the page opened. Until it is here, the same plain button stays, busy, so focus
 * stays on it and a second press cannot add again (review: a remount lost focus
 * and the busy state). If the code cannot be downloaded the plain button works
 * as before and the next intent tries again. The server and hydration render
 * the plain button (reviews PERF-2, ARC-6).
 */
export function AddToBasketButton(props: AddButtonProps) {
  const kind = props.kind === "meal-kit" ? "meal_kit" : "product";
  // Watches the basket the header reads (and each change writes) without
  // fetching it; watching also keeps a just-written basket in the cache.
  const { data: inBasket = false } = useQuery({
    queryKey: BASKET_QUERY_KEY,
    enabled: false,
    select: (basket: Basket) =>
      findLine(basket, kind, props.slug) !== undefined,
  });
  const [, setReady] = useState(0);
  const [failed, setFailed] = useState(false);
  const stepperReady = inBasket && loadedStepper() !== null;

  useEffect(() => {
    if (!inBasket || stepperReady || failed) return;
    let live = true;
    void loadStepper().then((loaded) => {
      if (!live) return;
      if (!loaded) return setFailed(true);
      // Focus is still on this card's Add button (a slow download): ask the
      // stepper to take it, whatever time has passed (WCAG 2.4.3).
      const active = document.activeElement;
      if (
        active?.getAttribute("data-item-slug") === props.slug &&
        active.getAttribute("data-item-kind") === props.kind
      ) {
        requestFocus(itemKey(props.kind, props.slug), "increase");
      }
      setReady((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [inBasket, stepperReady, failed, props.slug, props.kind]);

  if (stepperReady) return createElement(LoadedStepper, props);
  return (
    <PlainAddButton
      {...props}
      waiting={inBasket && !failed}
      onIntent={failed ? () => setFailed(false) : undefined}
    />
  );
}

/** The stepper, once its code is here (one stable component, defined outside render). */
function LoadedStepper(props: AddButtonProps) {
  const stepper = loadedStepper();
  return stepper ? createElement(stepper, props) : <PlainAddButton {...props} />;
}

import type { ComponentType } from "react";

import type { AddButtonProps } from "./plain-add-button";

/**
 * Loads the − n + stepper (basket-control.tsx) once, on demand (JS budget,
 * Phase 6 §7): when an item is in the basket, or on intent (hover, focus,
 * touch). A failed download is not remembered, so the next intent or basket
 * change tries again (review: a cached failure left the stepper off until reload).
 */
type Stepper = ComponentType<AddButtonProps>;

let loaded: Stepper | null = null;
let pending: Promise<Stepper | null> | null = null;

/** The stepper if its code is already here (render it at once, no extra render). */
export function loadedStepper(): Stepper | null {
  return loaded;
}

/** The stepper, or null if its code could not be downloaded this time. */
export function loadStepper(): Promise<Stepper | null> {
  if (loaded) return Promise.resolve(loaded);
  pending ??= import("./basket-control")
    .then((module) => (loaded = module.default))
    .catch(() => null)
    .finally(() => {
      pending = null;
    });
  return pending;
}

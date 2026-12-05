"use client";

import { lazy, Suspense } from "react";

import { BasketButton } from "@/components/navigation/basket-button";
import type { ZoneModel } from "@/features/catalogue/mappers";

const Live = lazy(() => import("./live-basket-button-impl"));

/**
 * The header's basket button. The page's first JavaScript holds only the plain
 * link to /basket (no count yet); the live version, with the count and the
 * slide-over basket, loads straight after the page (JS budget, D-072).
 */
export function LiveBasketButton(props: { zones: readonly ZoneModel[]; mediaOrigins: readonly string[] }) {
  return (
    <Suspense fallback={<BasketButton />}>
      <Live {...props} />
    </Suspense>
  );
}

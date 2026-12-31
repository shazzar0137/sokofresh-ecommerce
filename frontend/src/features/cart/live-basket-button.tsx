"use client";

import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";

import { BasketButton } from "@/components/navigation/basket-button";
import type { ZoneModel } from "@/features/catalogue/mappers";

// A chunk that cannot load leaves the plain link to /basket (review ARC-1).
const Live = lazy(() => import("./live-basket-button-impl").catch(() => ({ default: PlainBasketLink })));

function PlainBasketLink() {
  return <ShellButton />;
}

/**
 * The plain link, with the count when the basket is already in the cache (after
 * a page change in the same tab); it never reads the basket itself. Using the
 * query library here also puts it in the layout's first JavaScript, which every
 * page already loads, so pages no longer download a second copy of it (KI-053, D-108).
 */
export const SHELL_BASKET_KEY = ["basket"] as const; // BASKET_QUERY_KEY (basket-query.ts); a test keeps them equal
const itemCount = (basket: { item_count: number }) => basket.item_count;
function ShellButton() {
  // Watch only (enabled: false). The read, if the cache ever starts one, is basket-query's own (it waits for a sign-in, KI-036).
  const { data: count } = useQuery({
    queryKey: SHELL_BASKET_KEY,
    queryFn: () => import("./basket-query").then((m) => m.readBasket()),
    select: itemCount,
    staleTime: 30_000,
    enabled: false,
  });
  return <BasketButton count={count} />;
}

/**
 * The header's basket button. The page's first JavaScript holds only the plain
 * link to /basket (no count yet); the live version, with the count and the
 * slide-over basket, loads straight after the page (JS budget, D-072).
 */
export function LiveBasketButton(props: { zones: readonly ZoneModel[]; mediaOrigins: readonly string[] }) {
  return (
    <Suspense fallback={<ShellButton />}>
      <Live {...props} />
    </Suspense>
  );
}

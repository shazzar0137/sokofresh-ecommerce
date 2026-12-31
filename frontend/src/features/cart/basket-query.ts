"use client";

import { useQuery } from "@tanstack/react-query";

import type { components } from "@/api/schema";

import { waitForSignIn } from "./sign-in-hold";

/**
 * The visitor's basket, kept on the server (ADR-0011 item 1, CONTRACTS.md
 * F-21 to F-33) and read through TanStack Query under one cache key. There is
 * no browser copy besides this cache: every write returns the whole basket
 * (F-22), which replaces the cached one.
 *
 * Read in the browser only, through the same-origin rewrite (KI-027: no
 * server-rendered basket traffic). The API client is loaded when the query
 * first runs, so this file adds almost nothing to the first page load (KI-018).
 */

export type Basket = components["schemas"]["Basket"];
export type BasketLine = components["schemas"]["BasketLine"];
export type BasketItemKind = BasketLine["kind"];

export const BASKET_QUERY_KEY = ["basket"] as const;

/**
 * Basket reads wait while a sign-in code is being confirmed, in any tab (KI-036),
 * exactly as writes do (FE-2, sign-in-hold.ts). The session cookie is shared by
 * every tab, so a read sent with the old guest cookie during the confirmation
 * can reach the server after the sign-in has replaced the guest session; its
 * answer then deletes the session cookie, which by then is the new signed-in
 * one (the customer is signed out again), and a read just after it can take the one-time
 * "baskets combined" result before the sign-in form has read it. The sign-in
 * form reads the basket itself, outside this query, while it holds.
 */
let readsOnTheWay = 0;
const settledWaiters = new Set<() => void>();

export async function readBasket(): Promise<Basket> {
  const { getBasket } = await import("./basket-api"); // a slow download is not "on the network"
  await waitForSignIn();
  // Counted from here, with no await in between: a sign-in that starts after
  // this point waits for this read (basketReadsSettled), and one that started
  // before it has already held this read in waitForSignIn.
  readsOnTheWay += 1;
  try {
    return await getBasket();
  } finally {
    readsOnTheWay -= 1;
    if (readsOnTheWay === 0) for (const done of [...settledWaiters]) done();
  }
}

/** A read gives up after 15 s (api/client.ts); waiting longer would only stall sign-in. */
const SETTLE_LIMIT_MS = 15_000;

/**
 * Resolves when no basket read of this tab is on the network (a read waiting
 * for the hold is not counted, so this cannot wait for itself), or after
 * SETTLE_LIMIT_MS. The sign-in form calls it after starting the hold, before
 * sending the code.
 */
export function basketReadsSettled(): Promise<void> {
  if (readsOnTheWay === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(limit);
      settledWaiters.delete(done);
      resolve();
    };
    const limit = setTimeout(done, SETTLE_LIMIT_MS);
    settledWaiters.add(done);
  });
}

export function useBasket<T = Basket>(select?: (basket: Basket) => T) {
  return useQuery({
    queryKey: BASKET_QUERY_KEY,
    // `select` lets a card follow only its own line, so it re-renders only when
    // that line changes (review FR-11).
    select,
    queryFn: readBasket,
    // Prices and stock change during the day; the basket is refetched when the
    // visitor comes back to the tab, and after 30 s on the next use.
    staleTime: 30_000,
  });
}

/**
 * Watches the basket the header reads (and each change writes) without reading
 * it (`enabled: false`); watching also keeps a just-written basket in the cache.
 * It carries the same read as useBasket, so a refetch the cache starts from these
 * options still waits for a sign-in (KI-036), and development builds don't log
 * "No queryFn was passed" on every render (acceptance L-2).
 */
export function useWatchBasket<T>(select: (basket: Basket) => T) {
  return useQuery({ queryKey: BASKET_QUERY_KEY, select, queryFn: readBasket, staleTime: 30_000, enabled: false });
}

/** The basket line for an item, if the item is in the basket. */
export function findLine(
  basket: Basket | undefined,
  kind: BasketItemKind,
  slug: string,
): BasketLine | undefined {
  return basket?.lines.find((line) =>
    kind === "product"
      ? line.kind === "product" && line.product?.slug === slug
      : line.kind === "meal_kit" && line.meal_kit?.slug === slug,
  );
}

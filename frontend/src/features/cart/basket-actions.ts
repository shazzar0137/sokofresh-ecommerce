import type { QueryClient } from "@tanstack/react-query";

import { addLine, getBasket, removeLine, reviewPrices, setLineQuantity, setZone } from "./basket-api";
import { basketErrorMessage, capitalise, itemCount, lineName, priceChangeNote } from "./basket-messages";
import { tellOtherTabs } from "./basket-broadcast";
import { waitForSignIn } from "./sign-in-hold";
import { announceBasket } from "./basket-notice";
import { ApiError, userMessageFor } from "@/api/errors";

import { BASKET_QUERY_KEY, type Basket, type BasketItemKind, type BasketLine } from "./basket-query";
import { rememberLineLimit } from "./line-limits";

/**
 * Basket changes (F-3, F-4). Loaded on the first press, not with the page
 * (JS budget, KI-018).
 *
 * Every change waits for the API before anything is shown as done: the
 * response is the whole new basket (F-22), so the cache is replaced with it
 * and the visible counts, prices and totals always match the server. The
 * button shows a busy state meanwhile. Nothing is optimistic here, because a
 * guessed quantity would sit next to totals the server has not confirmed
 * (D-071). On failure the basket is unchanged and the reason is announced.
 *
 * Each function resolves to true on success, false on failure (already announced).
 */

// Basket writes go one at a time, in the order they were made, so a slower reply
// can never replace a newer one in the cache (re-review RR-5).
let queue: Promise<unknown> = Promise.resolve();

function run(
  queryClient: QueryClient,
  itemName: string,
  call: () => Promise<Basket>,
  success: (basket: Basket) => string | null,
  onRefused?: (error: unknown) => void,
  failureMessage: (error: unknown) => string | null = (error) => basketErrorMessage(error, itemName),
): Promise<boolean> {
  const result = queue.then(async () => {
    // A sign-in is being confirmed (here or in another tab): wait, then read the
    // basket again, which is now the account's (Stage A FE-2).
    if (await waitForSignIn()) {
      await queryClient.fetchQuery({ queryKey: BASKET_QUERY_KEY, queryFn: getBasket, staleTime: 0 }).catch(() => undefined);
    }
    return runNow(queryClient, call, success, onRefused, failureMessage);
  });
  queue = result.catch(() => undefined);
  return result;
}

async function runNow(
  queryClient: QueryClient,
  call: () => Promise<Basket>,
  success: (basket: Basket) => string | null,
  onRefused: ((error: unknown) => void) | undefined,
  failureMessage: (error: unknown) => string | null,
): Promise<boolean> {
  try {
    const basket = await call();
    // A read still in flight was answered before this write: drop it, so it can
    // never replace this newer answer (re-review RR2-2).
    await queryClient.cancelQueries({ queryKey: BASKET_QUERY_KEY });
    queryClient.setQueryData(BASKET_QUERY_KEY, basket);
    tellOtherTabs("basket-changed");
    const message = success(basket);
    if (message) announceBasket(message);
    return true;
  } catch (error) {
    onRefused?.(error);
    const message = failureMessage(error);
    if (message) announceBasket(message, "error");
    // The basket may have changed elsewhere (another tab, stock): show the server's view.
    void queryClient.invalidateQueries({ queryKey: BASKET_QUERY_KEY });
    return false;
  }
}

export function addToBasket(queryClient: QueryClient, kind: BasketItemKind, slug: string, itemName: string): Promise<boolean> {
  return run(queryClient, itemName, () => addLine(kind, slug), (basket) => `Added ${itemName}. Your basket has ${itemCount(basket.item_count)}.`);
}

/**
 * One more or one fewer. The new quantity is worked out when the request is
 * actually sent (after any earlier change), from the basket the server last
 * confirmed, so two quick presses (even on two cards for the same item) both
 * count (review FR-8).
 */
/**
 * The line as the server last confirmed it: by id, or by item when the id has
 * changed (baskets combined at sign-in while this change waited, FE-2).
 */
function currentLine(queryClient: QueryClient, line: BasketLine): BasketLine | undefined {
  const lines = queryClient.getQueryData<Basket>(BASKET_QUERY_KEY)?.lines ?? [];
  const slugOf = (l: BasketLine) => l.product?.slug ?? l.meal_kit?.slug;
  return lines.find((l) => l.id === line.id) ?? lines.find((l) => l.kind === line.kind && slugOf(l) === slugOf(line));
}

export function changeQuantityBy(queryClient: QueryClient, line: BasketLine, delta: 1 | -1): Promise<boolean> {
  const name = lineName(line);
  let target = line.quantity + delta;
  return run(
    queryClient,
    name,
    () => {
      const latest = currentLine(queryClient, line);
      target = Math.max(1, (latest?.quantity ?? line.quantity) + delta);
      return setLineQuantity(latest?.id ?? line.id, target);
    },
    (basket) => {
      const updated = basket.lines.find((l) => l.id === line.id);
      const now = updated?.quantity ?? target;
      return `${capitalise(name)}: ${now} in your basket. Basket total ${itemCount(basket.item_count)}.${priceChangeNote(updated)}`;
    },
    (error) => {
      if (error instanceof ApiError && error.maxQuantity !== undefined && (error.code === "insufficient_stock" || error.code === "quantity_limit")) {
        rememberLineLimit(line.id, error.maxQuantity);
      }
    },
  );
}

export function changeQuantity(queryClient: QueryClient, line: BasketLine, quantity: number): Promise<boolean> {
  const name = lineName(line);
  return run(
    queryClient,
    name,
    () => setLineQuantity(line.id, quantity),
    (basket) => {
      // The server's quantity, not the one asked for (re-review RR-6).
      const updated = basket.lines.find((l) => l.id === line.id);
      const now = updated?.quantity ?? quantity;
      return `${capitalise(name)}: ${now} in your basket. Basket total ${itemCount(basket.item_count)}.${priceChangeNote(updated)}`;
    },
    (error) => {
      if (error instanceof ApiError && error.maxQuantity !== undefined && (error.code === "insufficient_stock" || error.code === "quantity_limit")) {
        rememberLineLimit(line.id, error.maxQuantity);
      }
    },
  );
}

export function removeFromBasket(queryClient: QueryClient, line: BasketLine): Promise<boolean> {
  const name = lineName(line);
  return run(queryClient, name, () => removeLine(line.id), (basket) => `Removed ${name}. Your basket has ${itemCount(basket.item_count)}.`);
}

/** Sends the chosen delivery area to the basket (F-6, F-31). Quiet on success: the fee updates in place. */
/**
 * "refused": the basket said no (e.g. an area it doesn't serve); "failed": no
 * answer, a rate limit or a server error, worth trying again (review FR-4).
 */
export interface ZoneSyncResult {
  result: "ok" | "refused" | "failed";
  /** From a 429's Retry-After. */
  retryAfterSeconds?: number;
}

/**
 * `announceFailure: false` for an attempt that will be retried, so a weak
 * connection doesn't pile up error messages; only the final outcome is said
 * (re-review RR3-1).
 */
export async function syncZone(
  queryClient: QueryClient,
  slug: string | null,
  { announceFailure = true }: { announceFailure?: boolean } = {},
): Promise<ZoneSyncResult> {
  let refused = false;
  let retryAfterSeconds: number | undefined;
  const ok = await run(
    queryClient,
    "your delivery area",
    () => setZone(slug),
    () => null,
    (error) => {
      refused = error instanceof ApiError && [400, 404, 409, 422].includes(error.status);
      if (error instanceof ApiError) retryAfterSeconds = error.retryAfterSeconds;
    },
    (error) => {
      const isRefusal = error instanceof ApiError && [400, 404, 409, 422].includes(error.status);
      return announceFailure || isRefusal ? `${userMessageFor(error)} Your delivery area wasn't changed.` : null;
    },
  );
  return { result: ok ? "ok" : refused ? "refused" : "failed", retryAfterSeconds };
}

/** The customer has seen the changed prices (F-32). */
export function acknowledgePriceChanges(queryClient: QueryClient): Promise<boolean> {
  return run(queryClient, "your basket", reviewPrices, () => "Thanks. The new prices are now shown in your basket.");
}

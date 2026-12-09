import type { QueryClient } from "@tanstack/react-query";

import { addLine, getBasket, removeLine, reviewPrices, setLineQuantity, setZone } from "./basket-api";
import { basketErrorMessage, capitalise, itemCount, lineName, priceChangeNote } from "./basket-messages";
import { tellOtherTabs } from "./basket-broadcast";
import { waitForSignIn } from "./sign-in-hold";
import { announceBasket } from "./basket-notice";
import { ApiError, userMessageFor } from "@/api/errors";

import { BASKET_QUERY_KEY, type Basket, type BasketItemKind, type BasketLine } from "./basket-query";
import { rememberLineLimit, rememberLineRefusal } from "./line-limits";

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
      // Only a refresh before the change: no retries and no waiting for "online",
      // so a bad connection can't hold the queue (re-review SAF-4).
      await queryClient
        .fetchQuery({ queryKey: BASKET_QUERY_KEY, queryFn: getBasket, staleTime: 0, retry: false, networkMode: "always" })
        .catch(() => undefined);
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
  let lineId = line.id;
  let before = line.quantity;
  return run(
    queryClient,
    name,
    () => {
      const latest = currentLine(queryClient, line);
      lineId = latest?.id ?? line.id; // the account's line after a merge (SAF-5)
      before = latest?.quantity ?? line.quantity;
      target = Math.max(1, before + delta);
      return setLineQuantity(lineId, target);
    },
    (basket) => {
      const updated = basket.lines.find((l) => l.id === lineId);
      const now = updated?.quantity ?? target;
      return `${capitalise(name)}: ${now} in your basket. Basket total ${itemCount(basket.item_count)}.${priceChangeNote(updated)}`;
    },
    (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.maxQuantity !== undefined && (error.code === "insufficient_stock" || error.code === "quantity_limit")) {
        rememberLineLimit(lineId, error.maxQuantity);
      } else if (error.code === "insufficient_stock" && delta > 0) {
        rememberLineRefusal(lineId, before); // no number above the low-stock level (SAF-6)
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

/**
 * Removes a line. If it was combined into the account's line for the same item
 * while this waited for a sign-in (FE-2), nothing is removed: that line also
 * holds the account's own quantity, so the customer decides (re-review SAF-5).
 */
export function removeFromBasket(queryClient: QueryClient, line: BasketLine): Promise<boolean> {
  const name = lineName(line);
  let combinedInto: BasketLine | undefined;
  return run(
    queryClient,
    name,
    () => {
      const latest = currentLine(queryClient, line);
      const cached = queryClient.getQueryData<Basket>(BASKET_QUERY_KEY);
      if (latest && latest.id !== line.id && cached) {
        combinedInto = latest;
        return Promise.resolve(cached);
      }
      return removeLine(line.id);
    },
    (basket) =>
      combinedInto
        ? `${capitalise(name)} is now in your account's basket (${combinedInto.quantity}). Nothing was removed; remove it there if you don't want it.`
        : `Removed ${name}. Your basket has ${itemCount(basket.item_count)}.`,
  );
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
      if (error instanceof ApiError && error.status === 422) {
        // The area itself was refused (not served, or no longer): say that, not a form error (R-7).
        return "We don't deliver to that area. Choose another area; your basket keeps its delivery area.";
      }
      return announceFailure || isRefusal ? `${userMessageFor(error)} Your delivery area wasn't changed.` : null;
    },
  );
  return { result: ok ? "ok" : refused ? "refused" : "failed", retryAfterSeconds };
}

/** The customer has seen the changed prices (F-32). */
export function acknowledgePriceChanges(queryClient: QueryClient): Promise<boolean> {
  return run(queryClient, "your basket", reviewPrices, () => "Thanks. The new prices are now shown in your basket.");
}

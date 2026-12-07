"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import {
  adoptDeliveryArea,
  areaChoiceVersion,
  isAreaChoicePending,
  markAreaChoiceSynced,
  onAreaChangedInOtherTab,
  useDeliveryArea,
} from "@/features/delivery/delivery-area-store";

import type { ZoneSyncResult } from "./basket-actions";
import { BASKET_QUERY_KEY, type Basket } from "./basket-query";

/**
 * Keeps the delivery area in the browser and the basket's zone on the server
 * in step (F-6, CONTRACTS.md F-31). Once a basket exists, the server's zone
 * is the source of truth for the fee and the free-delivery progress.
 *
 * 1. The visitor picks an area and has a basket → the area is sent to the basket.
 * 2. The server's basket zone CHANGES (e.g. after signing in) → the browser
 *    takes it. Only a change is adopted, not every difference: a tab holding an
 *    older copy of the basket must not undo a newer choice (review ARC-2).
 * 3. The basket has items but no zone, and the browser has one → it is sent.
 *
 * When another tab changes the area, this tab reads its basket again instead
 * of comparing with an old copy (ARC-2). A choice made while an earlier one
 * is being sent is kept and sent next (ARC-7).
 *
 * Visitors without a basket are not sent anything: choosing an area while
 * browsing does not create a basket (or a session) on the server. The area is
 * sent once they add their first item (rule 3).
 *
 * An area the basket refused (e.g. one the shop has just closed) is not sent
 * again during this page view, so it cannot cause a loop of requests.
 */
export function useBasketZoneSync(basket: Basket | undefined): void {
  const queryClient = useQueryClient();
  const [slug] = useDeliveryArea();
  const refused = useRef(new Set<string>());
  const inflight = useRef(false);
  // Bumped to run the effect again when a newer choice waited for a request that
  // failed: the basket may come back unchanged, so nothing else would (RR2-1).
  const [retry, setRetry] = useState(0);
  // Failed (not refused) sends of the current choice: tried again a few times (FR-4).
  const failures = useRef({ version: -1, count: 0 });
  /** The server zone this tab last adopted or sent (undefined: none seen yet). */
  const knownServerZone = useRef<string | null | undefined>(undefined);

  useEffect(
    () => onAreaChangedInOtherTab(() => void queryClient.invalidateQueries({ queryKey: BASKET_QUERY_KEY })),
    [queryClient],
  );

  useEffect(() => {
    if (!basket || inflight.current) return;
    const basketZone = basket.zone?.slug ?? null;
    const hasBasket = basket.updated_at !== null;
    const serverZoneChanged = knownServerZone.current !== basketZone;
    knownServerZone.current = basketZone;

    let send: string | null | undefined;
    if (isAreaChoicePending()) {
      if (!hasBasket || slug === basketZone) markAreaChoiceSynced();
      else send = slug;
    } else if (basketZone !== null && basketZone !== slug && serverZoneChanged) {
      adoptDeliveryArea(basketZone);
    } else if (basketZone === null && slug !== null && basket.lines.length > 0) {
      send = slug;
    }

    if (send === undefined) return;
    const key = send ?? "(none)";
    if (refused.current.has(key)) {
      markAreaChoiceSynced();
      // Chosen again after a refusal: show the basket's zone again (re-review RR-4).
      if (slug !== (knownServerZone.current ?? null)) adoptDeliveryArea(knownServerZone.current ?? null);
      return;
    }
    const version = areaChoiceVersion();
    const retryLater = (): boolean => {
      if (failures.current.version !== version) failures.current = { version, count: 0 };
      failures.current.count += 1;
      if (failures.current.count > MAX_ZONE_RETRIES) return false;
      setTimeout(() => setRetry((n) => n + 1), ZONE_RETRY_MS * failures.current.count);
      return true;
    };
    inflight.current = true;
    void import("./basket-actions")
      .then((actions) => actions.syncZone(queryClient, send))
      .catch((): ZoneSyncResult => "failed")
      .then((result) => {
        if (result === "ok") {
          knownServerZone.current = send;
        } else if (result === "failed" && areaChoiceVersion() === version && retryLater()) {
          // No answer, or a temporary error: keep the choice and try again soon,
          // instead of treating the area as refused (review FR-4).
          return "retry";
        } else {
          // Only a real refusal is remembered; after repeated failures the choice can be tried again later.
          if (result === "refused") refused.current.add(key);
          // Show the basket's own zone again (or none), not the refused one, unless
          // the visitor has already chosen something newer (re-review RR-3).
          if (areaChoiceVersion() === version) adoptDeliveryArea(knownServerZone.current ?? null);
        }
      })
      .then((outcome) => {
        inflight.current = false;
        if (outcome === "retry") return;
        // Only this choice is done: a newer one stays pending and is sent next.
        // On success the basket in the cache changes, so this effect runs again; on
        // failure it may not, so a newer choice still waiting triggers a retry.
        markAreaChoiceSynced(version);
        if (isAreaChoicePending()) setRetry((n) => n + 1);
      });
  }, [basket, slug, queryClient, retry]);
}

const MAX_ZONE_RETRIES = 3;
const ZONE_RETRY_MS = 5_000;

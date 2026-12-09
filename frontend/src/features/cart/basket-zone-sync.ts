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
import { announceBasket } from "./notice-store";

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
  // Failed (not refused) sends of one choice: tried again a few times, quietly
  // until the last (FR-4, re-review RR3-1, RR3-5).
  const failures = useRef({ key: "", count: 0 });
  // One scheduled retry at most; cleared on unmount (re-review RR3-4).
  const retryTimer = useRef<{ id: ReturnType<typeof setTimeout>; version: number } | null>(null);
  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current.id);
      retryTimer.current = null; // so a re-run effect isn't blocked (RR4-3)
    },
    [],
  );
  /** The server zone this tab last adopted or sent (undefined: none seen yet). */
  const knownServerZone = useRef<string | null | undefined>(undefined);

  useEffect(
    () => onAreaChangedInOtherTab(() => void queryClient.invalidateQueries({ queryKey: BASKET_QUERY_KEY })),
    [queryClient],
  );

  useEffect(() => {
    if (!basket || inflight.current) return;
    if (retryTimer.current) {
      // A retry is waiting: don't send early (a refetch would skip the pause),
      // unless the visitor has chosen something newer since.
      if (retryTimer.current.version === areaChoiceVersion()) return;
      clearTimeout(retryTimer.current.id);
      retryTimer.current = null;
    }
    const basketZone = basket.zone?.slug ?? null;
    const hasBasket = basket.updated_at !== null;

    // The shop no longer serves the area this browser remembers (the basket says
    // so with zone_unavailable): forget it quietly and never send it again. The
    // basket explains it in its own note (integration review R-7).
    const closedZone = basket.warnings.find((w) => w.code === "zone_unavailable")?.zone ?? null;
    if (closedZone !== null && slug === closedZone) {
      refused.current.add(closedZone);
      knownServerZone.current = basketZone;
      markAreaChoiceSynced();
      adoptDeliveryArea(basketZone);
      return;
    }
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
    const attempt = `${version}:${key}`;
    if (failures.current.key !== attempt) failures.current = { key: attempt, count: 0 };
    const willRetry = failures.current.count < MAX_ZONE_RETRIES;
    inflight.current = true;
    void import("./basket-actions")
      .then((actions) => actions.syncZone(queryClient, send, { announceFailure: !willRetry }))
      .catch((): ZoneSyncResult => {
        // The code for sending couldn't be downloaded: on the last try, still say so (RR4-2).
        if (!willRetry) announceBasket("We couldn't reach SokoFresh. Check your connection and try again. Your delivery area wasn't changed.", "error");
        return { result: "failed" };
      })
      .then(({ result, retryAfterSeconds }) => {
        inflight.current = false;
        if (result === "ok") {
          knownServerZone.current = send;
          failures.current = { key: "", count: 0 };
        } else if (result === "refused") {
          refused.current.add(key);
          // Show the basket's own zone again (or none), not the refused one, unless
          // the visitor has already chosen something newer (re-review RR-3).
          if (areaChoiceVersion() === version) adoptDeliveryArea(knownServerZone.current ?? null);
        } else if (areaChoiceVersion() === version && willRetry) {
          // No answer, or a temporary error: keep the choice and try again soon (FR-4).
          failures.current.count += 1;
          const wait = Math.max(ZONE_RETRY_MS * failures.current.count, (retryAfterSeconds ?? 0) * 1000);
          retryTimer.current = {
            version,
            id: setTimeout(() => {
              retryTimer.current = null;
              setRetry((n) => n + 1);
            }, wait),
          };
          return;
        } else if (areaChoiceVersion() === version) {
          // Still failing after the retries (the visitor was told once): show the
          // basket's zone again, so the screen matches "wasn't changed"; it is not
          // marked refused, so choosing the area again sends it again (RR4-1).
          adoptDeliveryArea(knownServerZone.current ?? null);
        }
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

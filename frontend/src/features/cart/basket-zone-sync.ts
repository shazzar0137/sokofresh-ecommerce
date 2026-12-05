"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { adoptDeliveryArea, isAreaChoicePending, markAreaChoiceSynced, useDeliveryArea } from "@/features/delivery/delivery-area-store";

import type { Basket } from "./basket-query";

/**
 * Keeps the delivery area in the browser and the basket's zone on the server
 * in step (F-6, CONTRACTS.md F-31). Once a basket exists, the server's zone
 * is the source of truth for the fee and the free-delivery progress.
 *
 * 1. The visitor picks an area and has a basket → the area is sent to the basket.
 * 2. The basket already has a zone that differs (e.g. after signing in) → the
 *    browser takes the basket's zone.
 * 3. The basket has items but no zone, and the browser has one → it is sent.
 *
 * Visitors without a basket are not sent anything: choosing an area while
 * browsing does not create a basket (or a session) on the server. The area is
 * sent once they add their first item (rule 3).
 *
 * An area the basket refused (e.g. one the shop has just closed) is not sent
 * again during this page view, so it cannot cause a loop of requests; the
 * browser then goes back to the basket's own zone (rule 2).
 */
export function useBasketZoneSync(basket: Basket | undefined): void {
  const queryClient = useQueryClient();
  const [slug] = useDeliveryArea();
  const refused = useRef(new Set<string>());
  const inflight = useRef(false);

  useEffect(() => {
    if (!basket || inflight.current) return;
    const basketZone = basket.zone?.slug ?? null;
    const hasBasket = basket.updated_at !== null;

    let send: string | null | undefined;
    if (isAreaChoicePending()) {
      if (!hasBasket || slug === basketZone) markAreaChoiceSynced();
      else send = slug;
    } else if (basketZone !== null && basketZone !== slug) {
      adoptDeliveryArea(basketZone);
    } else if (basketZone === null && slug !== null && basket.lines.length > 0) {
      send = slug;
    }

    if (send === undefined) return;
    const key = send ?? "(none)";
    if (refused.current.has(key)) {
      markAreaChoiceSynced();
      return;
    }
    inflight.current = true;
    void import("./basket-actions")
      .then((actions) => actions.syncZone(queryClient, send))
      .catch(() => false)
      .then((ok) => {
        if (!ok) refused.current.add(key);
      })
      .finally(() => {
        inflight.current = false;
        markAreaChoiceSynced();
      });
  }, [basket, slug, queryClient]);
}

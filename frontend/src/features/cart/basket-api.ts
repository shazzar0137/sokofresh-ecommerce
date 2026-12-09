import { api, unwrap } from "@/api/client";

import type { Basket, BasketItemKind } from "./basket-query";

/**
 * The basket endpoints (contract v0.3.x). Every call returns the whole basket
 * (F-22). Writes carry the CSRF header through the shared client (F-24).
 * Loaded on demand (see basket-query.ts).
 */

export function getBasket(): Promise<Basket> {
  return unwrap(api.GET("/api/v1/basket"));
}

export function addLine(kind: BasketItemKind, slug: string, quantity = 1): Promise<Basket> {
  const body = kind === "product" ? { product: slug, quantity } : { meal_kit: slug, quantity };
  return unwrap(api.POST("/api/v1/basket/lines", { body }));
}

export function setLineQuantity(lineId: string, quantity: number): Promise<Basket> {
  return unwrap(api.PATCH("/api/v1/basket/lines/{line_id}", { params: { path: { line_id: lineId } }, body: { quantity } }));
}

export function removeLine(lineId: string): Promise<Basket> {
  return unwrap(api.DELETE("/api/v1/basket/lines/{line_id}", { params: { path: { line_id: lineId } } }));
}

export function setZone(zone: string | null): Promise<Basket> {
  return unwrap(api.PUT("/api/v1/basket/zone", { body: { zone } }));
}

/** The customer has seen the price changes (F-32). */
export function reviewPrices(): Promise<Basket> {
  return unwrap(api.POST("/api/v1/basket/review"));
}

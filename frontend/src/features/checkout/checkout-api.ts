import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";
import { noteServerDate } from "@/features/payments/server-clock";

/**
 * The checkout endpoints of contract v0.4.0 (C-1…C-9). Every call needs a
 * signed-in customer; writes carry the CSRF header through the shared client.
 * The server decides zones, fees, totals, stock and statuses: these functions
 * only send what the customer chose and return what the server says.
 */

type S = components["schemas"];
export type Address = S["Address"];
export type AddressWrite = S["AddressWriteRequest"];
export type DeliveryQuote = S["DeliveryQuote"];
export type DeliverySlot = S["DeliverySlot"];
export type Order = S["Order"];
export type OrderSummary = S["OrderSummary"];
export type OrderTotals = S["OrderTotals"];
export type OrderStatus = S["OrderStatusEnum"];
export type PaymentTiming = S["PaymentTimingEnum"];
export type PlaceOrderBody = S["PlaceOrderRequest"];
export type OrderPage = S["PaginatedOrderSummaryList"];

export function listAddresses(): Promise<Address[]> {
  return unwrap(api.GET("/api/v1/addresses"));
}

export function createAddress(body: AddressWrite): Promise<Address> {
  return unwrap(api.POST("/api/v1/addresses", { body }));
}

export function updateAddress(id: string, body: Partial<AddressWrite>): Promise<Address> {
  return unwrap(api.PATCH("/api/v1/addresses/{address_id}", { params: { path: { address_id: id } }, body }));
}

export function deleteAddress(id: string): Promise<void> {
  return unwrap(api.DELETE("/api/v1/addresses/{address_id}", { params: { path: { address_id: id } } }));
}

export function getQuote(address: string): Promise<DeliveryQuote> {
  return unwrap(api.POST("/api/v1/delivery/quote", { body: { address } }));
}

/** C-7. `key` is the attempt's Idempotency-Key (place-attempt.ts decides when it is new). */
export function placeOrder(key: string, body: PlaceOrderBody): Promise<Order> {
  return unwrap(api.POST("/api/v1/orders", { params: { header: { "Idempotency-Key": key } }, body }));
}

export function listOrders(page = 1): Promise<OrderPage> {
  return unwrap(api.GET("/api/v1/orders", { params: { query: { page } } }));
}

export function getOrder(reference: string): Promise<Order> {
  const result = api.GET("/api/v1/orders/{reference}", { params: { path: { reference } } });
  // The pay screen counts time by the server's clock, not the phone's (KI-054).
  void result.then((r) => noteServerDate(r.response.headers.get("Date")), () => {});
  return unwrap(result);
}

"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { ApiError } from "@/api/errors";

import { getOrder, getQuote, listAddresses, listOrders, type Order } from "./checkout-api";

/**
 * TanStack Query reads for checkout and orders. Nothing is kept in the
 * browser beyond this cache; every page asks the server again on opening.
 */

export const ADDRESSES_QUERY_KEY = ["checkout", "addresses"] as const;

/** Only "no answer" errors are retried; an answer such as 404 or 401 is final. */
const retryNoAnswer = (count: number, error: unknown) => count < 2 && error instanceof ApiError && error.isRetryable;

export function useAddresses(enabled = true) {
  return useQuery({ queryKey: ADDRESSES_QUERY_KEY, queryFn: listAddresses, enabled, staleTime: 0, retry: retryNoAnswer });
}

export const quoteQueryKey = (address: string | null) => ["checkout", "quote", address] as const;

/** The delivery quote for an address: always fresh (prices, fees and slots change). */
export function useQuote(address: string | null) {
  return useQuery({
    queryKey: quoteQueryKey(address),
    queryFn: () => getQuote(address!),
    enabled: address !== null,
    staleTime: 0,
    gcTime: 0,
    retry: retryNoAnswer,
    refetchOnWindowFocus: false,
    // Once the server has answered (a quote, or e.g. 422 address_outside_zone), a returning connection
    // must not read the quote again behind the customer's back: it would reset the step they are on.
    // Placing the order checks prices, stock and the slot again anyway. After "no answer" errors it does.
    refetchOnReconnect: (query) => query.state.status === "error" && query.state.error instanceof ApiError && query.state.error.isRetryable,
  });
}

export function useOrders(page: number) {
  return useQuery({ queryKey: ["orders", "list", page], queryFn: () => listOrders(page), placeholderData: keepPreviousData, staleTime: 0, retry: retryNoAnswer });
}

/**
 * Staff decisions are not pushed (contract v0.5.0): while a code is being checked,
 * the order is read again every 30 s (only while the tab is visible).
 */
export function orderRefreshMs(order: Order | undefined): number | false {
  if (!order) return false;
  const checking = order.status === "awaiting_verification" || order.payments.some((p) => p.status === "awaiting_verification" || p.status === "late");
  return checking ? 30_000 : false;
}

export function useOrder(reference: string) {
  return useQuery({
    queryKey: ["orders", "detail", reference.toUpperCase()],
    queryFn: () => getOrder(reference),
    staleTime: 0,
    retry: retryNoAnswer,
    refetchInterval: (query) => orderRefreshMs(query.state.data),
  });
}

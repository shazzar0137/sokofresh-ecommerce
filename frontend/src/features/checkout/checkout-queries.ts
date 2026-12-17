"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { ApiError } from "@/api/errors";

import { getOrder, getQuote, listAddresses, listOrders } from "./checkout-api";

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

/** The delivery quote for an address: always fresh (prices, fees and slots change). */
export function useQuote(address: string | null) {
  return useQuery({
    queryKey: ["checkout", "quote", address],
    queryFn: () => getQuote(address!),
    enabled: address !== null,
    staleTime: 0,
    gcTime: 0,
    retry: retryNoAnswer,
    refetchOnWindowFocus: false,
  });
}

export function useOrders(page: number) {
  return useQuery({ queryKey: ["orders", "list", page], queryFn: () => listOrders(page), placeholderData: keepPreviousData, staleTime: 0, retry: retryNoAnswer });
}

export function useOrder(reference: string) {
  return useQuery({ queryKey: ["orders", "detail", reference.toUpperCase()], queryFn: () => getOrder(reference), staleTime: 0, retry: retryNoAnswer });
}

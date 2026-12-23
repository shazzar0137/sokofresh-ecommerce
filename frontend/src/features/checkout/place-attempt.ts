import { ApiError } from "@/api/errors";

import type { Order, PlaceOrderBody } from "./checkout-api";

/**
 * The Idempotency-Key lifecycle for placing an order (CONTRACTS.md "Placing an
 * order (C-7)", client rule):
 * - a press of "Place order" is a new attempt with a new key, unless the outcome
 *   of the same, unchanged request is still unknown: then it repeats that key;
 * - only automatic retries of that press (no answer: network error, timeout,
 *   502/503/504) send the same key and the same body again, so a request that
 *   reached the server and placed the order comes back as the original order
 *   (200 replay) instead of a second order;
 * - accepting new totals, or changing the address, slot or payment option, is
 *   a new press, so a new key.
 *
 * The backend's idempotency is what makes this correct; the client's double-
 * submit guard (a disabled button) only avoids needless requests.
 */

export interface PlaceAttempt {
  readonly key: string;
  /** The body this key was made for, in canonical form. */
  readonly signature: string;
}

/** Canonical form of the hashed fields (key order and letter case fixed), as the backend compares them. */
export function bodySignature(body: PlaceOrderBody): string {
  return JSON.stringify({
    address: body.address.toLowerCase(),
    expected_total_kes: body.expected_total_kes,
    payment_timing: body.payment_timing,
    slot: body.slot ? body.slot.toLowerCase() : null,
  });
}

/** A new attempt: call once per press of "Place order". */
export function startAttempt(body: PlaceOrderBody, newKey: () => string = () => crypto.randomUUID()): PlaceAttempt {
  return { key: newKey(), signature: bodySignature(body) };
}

/** Whether an error means "no answer", so the same attempt may be sent again. */
export function isNoAnswer(error: unknown): boolean {
  // network error, timeout, 502/503/504: the order may or may not have been placed, and the
  // same key makes a repeat safe (the server replays the order, or checks the request afresh).
  return error instanceof ApiError && error.isRetryable;
}

/**
 * Whether the outcome is unknown: no answer, any 5xx, or an answer that
 * couldn't be read. The order might have been placed, so the next press must
 * repeat the same attempt (same key), never start a new one. A 4xx is an
 * answer that recorded nothing (contract), so the next press is a new attempt,
 * except after an unanswered send (`answeredBeforeKeyCheck`).
 */
export function outcomeUnknown(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  if (!(error instanceof ApiError)) return true; // not an API answer at all
  return error.status >= 500 || error.code === "invalid_response";
}

/**
 * 401, 403 and 429 are answered before the server looks up the key, so after an
 * unanswered send they say nothing about whether that send placed the order: the
 * outcome is still unknown and the key must be kept. Any other 4xx comes after
 * the lookup (a placed order would have been replayed), so nothing was placed.
 */
export function answeredBeforeKeyCheck(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 429);
}

export interface SendOptions {
  /** Called for every send that got no answer, before an automatic retry. */
  onNoAnswer?: () => void;
  /** Automatic retries after the first try (default 2). */
  retries?: number;
  /** Wait before retry n (1-based), in ms. */
  delayMs?: (retry: number) => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Sends one attempt, retrying automatically (same key, same body) only when
 * there was no answer. Any answer from the server (success or a 4xx/409) ends it.
 */
export async function sendAttempt(
  attempt: PlaceAttempt,
  body: PlaceOrderBody,
  send: (key: string, body: PlaceOrderBody) => Promise<Order>,
  { onNoAnswer, retries = 2, delayMs = (n) => 1000 * n, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: SendOptions = {},
): Promise<Order> {
  if (bodySignature(body) !== attempt.signature) {
    // A changed request must never reuse a key (it would be 422 idempotency_key_reused after a success).
    throw new Error("The order details changed: start a new attempt.");
  }
  for (let tryNumber = 0; ; tryNumber += 1) {
    try {
      return await send(attempt.key, body);
    } catch (error) {
      if (!isNoAnswer(error)) throw error;
      onNoAnswer?.();
      if (tryNumber >= retries) throw error;
      await sleep(delayMs(tryNumber + 1));
    }
  }
}

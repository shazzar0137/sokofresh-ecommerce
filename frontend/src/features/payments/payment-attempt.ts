import { ApiError } from "@/api/errors";
import type { Order } from "@/features/checkout/checkout-api";
import { answeredBeforeKeyCheck, isNoAnswer, outcomeUnknown } from "@/features/checkout/place-attempt";

/**
 * The Idempotency-Key lifecycle for sending an M-Pesa code (contract v0.5.0 P-1,
 * same rules as placing an order, place-attempt.ts):
 * - a new code is a new attempt with a new key;
 * - while the outcome of a send is unknown (no answer, 5xx, unreadable), the
 *   attempt is kept: sending the same code again repeats the same key, so a code
 *   that did reach the server comes back as a 200 replay, never a refusal and
 *   never "not paid";
 * - only automatic retries (no answer) resend without a press;
 * - any answer from the server ends the attempt (a 501 "not built yet" too).
 * Kept in memory for the tab's life: after a reload the order itself shows
 * whether the code arrived.
 */
export interface PaymentAttempt {
  readonly key: string;
  readonly reference: string;
  readonly code: string;
}

const kept = new Map<string, PaymentAttempt>();
const id = (reference: string) => reference.trim().toUpperCase();

/** The attempt for this code: the kept one when its outcome is unknown, else a new one. */
export function paymentAttempt(reference: string, code: string, newKey: () => string = () => crypto.randomUUID()): PaymentAttempt {
  const previous = kept.get(id(reference));
  if (previous && previous.code === code) return previous;
  return { key: newKey(), reference: id(reference), code };
}

/** An attempt whose outcome is still unknown, if any. */
export function keptAttempt(reference: string): PaymentAttempt | undefined {
  return kept.get(id(reference));
}

/** Drop a kept attempt (the order shows the code arrived, or the order ended). */
export function forgetAttempt(reference: string): void {
  kept.delete(id(reference));
}

export interface SendOptions {
  /** Called for every send that got no answer, before an automatic retry. */
  onNoAnswer?: () => void;
  retries?: number;
  delayMs?: (retry: number) => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Sends the attempt, retrying (same key, same code) only when there was no answer. */
export async function sendPayment(
  attempt: PaymentAttempt,
  send: (attempt: PaymentAttempt) => Promise<Order>,
  { onNoAnswer, retries = 2, delayMs = (n) => 1500 * n, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: SendOptions = {},
): Promise<Order> {
  let unanswered = kept.get(attempt.reference) === attempt; // a kept attempt had an unanswered send before
  kept.set(attempt.reference, attempt);
  for (let tryNumber = 0; ; tryNumber += 1) {
    try {
      const order = await send(attempt);
      kept.delete(attempt.reference);
      return order;
    } catch (error) {
      if (isNoAnswer(error)) {
        unanswered = true;
        onNoAnswer?.();
        if (tryNumber < retries) {
          await sleep(delayMs(tryNumber + 1));
          continue;
        }
      }
      // 501 is the server saying P-1 is not built yet (contract v0.5.0): a clear answer, nothing taken.
      const notBuilt = error instanceof ApiError && error.code === "not_implemented";
      const unknown = !notBuilt && (outcomeUnknown(error) || (unanswered && answeredBeforeKeyCheck(error)));
      if (!unknown) kept.delete(attempt.reference);
      throw error;
    }
  }
}

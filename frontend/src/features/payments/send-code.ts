import { ApiError, userMessageFor } from "@/api/errors";
import type { Order } from "@/features/checkout/checkout-api";

import { submitPayment } from "./payment-api";
import { forgetAttempt, keptAttempt, paymentAttempt, sendPayment } from "./payment-attempt";

/**
 * Sending an M-Pesa code from the pay panel (contract v0.5.0 P-1). Downloaded
 * only when the customer sends a code, so the order page's first view stays
 * within 170 kB (D-102). The pay panel turns each result into words.
 */
export type SendResult =
  | { kind: "sent"; order: Order }
  /** No clear answer: the code may have arrived. Keep the same key; never say "not paid". */
  | { kind: "unknown"; code: string; signIn: boolean }
  /** The server says the code's format is wrong (the screen's own check normally catches this). */
  | { kind: "invalid" }
  | { kind: "refused"; message: string; signIn: boolean; refresh: boolean };

const REFUSALS: Partial<Record<string, string>> = {
  payment_not_expected: "This order is paid when it’s delivered, so there’s no code to send here.",
  order_already_paid: "We’ve already received the payment for this order.",
  payment_pending: "We’re still checking a code for this order. Please wait for that check.",
  payment_attempts_exhausted: "We can’t take more codes for this order. If you’ve paid, please contact us.",
  // Never says whose order the code is on (contract v0.5.0).
  mpesa_code_used: "That code has already been used. Check the code in your M-Pesa message. If you think this is wrong, please contact us.",
  not_implemented: "You can’t send M-Pesa codes here yet. Please try again later.",
  idempotency_key_reused: "Please send the code again.",
  not_found: "We couldn’t find this order.",
  not_authenticated: "You’ve been signed out. Sign in again, then send your code.",
};

export async function sendCode(reference: string, code: string): Promise<SendResult> {
  try {
    return { kind: "sent", order: await sendPayment(paymentAttempt(reference, code), submitPayment) };
  } catch (failure) {
    const kept = keptAttempt(reference);
    const reason = failure instanceof ApiError ? failure.code : "";
    // Still unknown (the server may have it); a 401 after a lost answer also needs a fresh sign-in.
    if (kept) return { kind: "unknown", code: kept.code, signIn: reason === "not_authenticated" };
    if (reason === "validation_error") return { kind: "invalid" };
    return {
      kind: "refused",
      message: REFUSALS[reason] ?? userMessageFor(failure),
      signIn: reason === "not_authenticated",
      refresh: reason === "order_already_paid" || reason === "payment_pending",
    };
  }
}

/** The code whose outcome is still unknown, if any. */
export function unknownCode(reference: string): string | undefined {
  return keptAttempt(reference)?.code;
}

/** Forget a kept attempt once the order shows its code arrived. */
export function settle(order: Order): void {
  const kept = keptAttempt(order.reference);
  if (kept && order.payments.some((p) => p.mpesa_code === kept.code)) forgetAttempt(order.reference);
}

import type { Order } from "@/features/checkout/checkout-api";

/**
 * What the pay panel shows for an order, worked out only from what the server
 * says (contract v0.5.0, agreed at e9a79a0, D-105) and the clock. The page
 * never decides that an order is paid: staff do, in Django admin (ADR-0012).
 *
 * Coordinator rulings (2026-12-31): never "You haven't been charged" (a customer
 * may pay early, and a refused code is not in `payments`); a pay-on-delivery
 * order that ended before delivery with no codes has nothing to pay; a confirmed
 * order can also have a refund due (paid twice): both facts are shown.
 */
export type PaymentView =
  /** Pay now, waiting: Pochi details, the exact amount, the reference and the end time. */
  | {
      kind: "waiting";
      total: number;
      reference: string;
      pochiNumber: string;
      pochiName: string;
      until: string;
      attemptsLeft: number | null;
      /** The last code was not found by staff: say so, and ask for it again. */
      lastRejected: boolean;
    }
  /** Pay now, waiting, but the server gives no payment details (no Pochi number set). */
  | { kind: "details_unavailable"; until: string | null }
  /** Pay now, and the time to pay has ended (or the order was cancelled): a code may still be sent ("late"). */
  | { kind: "ended"; reason: "time" | "not_found" | "cancelled"; canSendCode: boolean; lastRejected: boolean }
  /** A code is being checked by staff. */
  | { kind: "checking" }
  /** A code sent after the order ended is being checked. */
  | { kind: "late_checking" }
  /** Payment received; `extraRefund` when another payment for it is to be, or was, sent back. */
  | { kind: "paid"; extraRefund: "due" | "sent" | null }
  | { kind: "refund_due" }
  | { kind: "refunded" }
  /** Pay on delivery, order still open. */
  | { kind: "pay_on_delivery" }
  /** Pay on delivery, ended before delivery with no codes. */
  | { kind: "nothing_to_pay" };

const PAID_STATUSES = new Set<Order["status"]>(["confirmed", "preparing", "out_for_delivery", "delivered"]);
const ENDED_STATUSES = new Set<Order["status"]>(["expired", "cancelled"]);

export function paymentView(order: Order, now: number, { serverTimeKnown = true }: { serverTimeKnown?: boolean } = {}): PaymentView | null {
  const has = (status: Order["payments"][number]["status"]) => order.payments.some((p) => p.status === status);
  const lastRejected = order.payments[0]?.status === "rejected";

  if (order.payment_timing === "pay_on_delivery") {
    if (ENDED_STATUSES.has(order.status)) {
      if (has("refund_due")) return { kind: "refund_due" };
      if (has("late") || has("awaiting_verification")) return { kind: "late_checking" };
      if (has("refunded")) return { kind: "refunded" };
      return order.payments.length === 0 ? { kind: "nothing_to_pay" } : null;
    }
    if (!PAID_STATUSES.has(order.status)) return null;
    // A live or delivered order: a customer may pay early, or twice (a refund due on a confirmed order).
    if (has("awaiting_verification")) return { kind: "checking" };
    if (has("paid")) return { kind: "paid", extraRefund: has("refund_due") ? "due" : has("refunded") ? "sent" : null };
    return order.status === "delivered" ? null : { kind: "pay_on_delivery" };
  }

  if (order.payment_timing !== "pay_now") return null;
  switch (order.status) {
    case "awaiting_payment": {
      // Follow the server (KI-054): while it gives the payment details, show them, whatever the clock says.
      // `now` is the server's time (server-clock.ts); without details, a passed end means the time is over.
      const pay = order.payment_instructions;
      if (!pay) {
        const ends = order.reserved_until ? Date.parse(order.reserved_until) : NaN;
        if (serverTimeKnown && Number.isFinite(ends) && ends <= now) return { kind: "ended", reason: "time", canSendCode: true, lastRejected };
        return { kind: "details_unavailable", until: order.reserved_until };
      }
      return {
        kind: "waiting",
        total: order.totals.total_kes,
        reference: order.reference,
        pochiNumber: pay.pochi_number,
        pochiName: pay.pochi_name,
        until: order.reserved_until ?? "",
        attemptsLeft: order.payment_attempts_left,
        lastRejected,
      };
    }
    case "awaiting_verification":
      return { kind: "checking" };
    case "expired":
    case "cancelled": {
      if (has("refund_due")) return { kind: "refund_due" };
      if (has("late") || has("awaiting_verification")) return { kind: "late_checking" };
      if (has("refunded")) return { kind: "refunded" };
      const reason = order.status === "expired" ? "time" : order.payment_attempts_left === 0 ? "not_found" : "cancelled";
      // A code may still be sent (recorded as late, D-093); the server's 409 says when no more are taken.
      return { kind: "ended", reason, canSendCode: true, lastRejected };
    }
    default:
      if (!PAID_STATUSES.has(order.status)) return null; // a status this version doesn't know: show nothing rather than guess
      return { kind: "paid", extraRefund: has("refund_due") ? "due" : has("refunded") ? "sent" : null };
  }
}

/** The contract's rule: spaces removed, letters made capital, then exactly 10 letters and digits. */
export function checkMpesaCode(input: string): { code: string } | { error: string } {
  const code = input.replace(/\s+/g, "").toUpperCase();
  if (code.length === 0) return { error: "Enter the code from your M-Pesa message." };
  return /^[A-Z0-9]{10}$/.test(code) ? { code } : { error: "The M-Pesa code has 10 letters and numbers. Check your M-Pesa message." };
}

/** "20 minutes", "1 minute", "less than a minute"; null once the time has ended or is unknown. */
export function timeLeftWords(until: string, now: number): string | null {
  const left = Date.parse(until) - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  if (left < 60_000) return "less than a minute";
  const minutes = Math.ceil(left / 60_000);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

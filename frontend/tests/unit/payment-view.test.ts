import { describe, expect, it } from "vitest";

import type { Order } from "@/features/checkout/checkout-api";
import { checkMpesaCode, paymentView, timeLeftWords } from "@/features/payments/payment-view";

/**
 * The pay panel's state comes only from what the server says (contract v0.5.0,
 * D-105) and the clock; the page never decides that an order is paid.
 * Coordinator rulings (2026-12-31): never "You haven't been charged"; a
 * pay-on-delivery order that ended with no codes has "nothing to pay"; a
 * confirmed order can also have a refund due (paid twice): both are shown.
 */
const NOW = Date.parse("2026-12-31T10:00:00+03:00");
const LATER = "2026-12-31T10:20:00+03:00";
const EARLIER = "2026-12-31T09:50:00+03:00";
const POCHI = { method: "pochi_la_biashara", pochi_number: "0700000999", pochi_name: "SokoFresh Test Shop" } as const;

function order(overrides: Partial<Order>): Order {
  return {
    reference: "SF-TEST0001",
    status: "awaiting_payment",
    payment_timing: "pay_now",
    reserved_until: LATER,
    placed_at: EARLIER,
    address: { label: "", address_text: "Plot 12", landmark: "", latitude: "-1.29", longitude: "36.78" },
    delivery: { zone: { slug: "kilimani", name: "Kilimani", county: "nairobi", mode: "fast" }, mode: "fast", slot: null, eta_min_minutes: 60, eta_max_minutes: 120 },
    lines: [],
    totals: { subtotal_kes: 500, kit_savings_kes: 0, delivery_fee_kes: 100, total_kes: 600 },
    history: [],
    payment_status: null,
    payments: [],
    payment_attempts_left: 3,
    payment_instructions: POCHI,
    ...overrides,
  } as Order;
}
const code = (status: Order["payments"][number]["status"]) => ({ mpesa_code: "TEST000001", status, submitted_at: EARLIER, decided_at: null });

describe("paymentView: pay now", () => {
  it("waiting with instructions: what to pay, to whom, the reference and the end time", () => {
    expect(paymentView(order({}), NOW)).toEqual({
      kind: "waiting",
      total: 600,
      reference: "SF-TEST0001",
      pochiNumber: "0700000999",
      pochiName: "SokoFresh Test Shop",
      until: LATER,
      attemptsLeft: 3,
      lastRejected: false,
    });
  });

  it("after a code was not found: waiting again, with the tries left", () => {
    const view = paymentView(order({ payment_status: "rejected", payments: [code("rejected")], payment_attempts_left: 2 }), NOW);
    expect(view).toMatchObject({ kind: "waiting", lastRejected: true, attemptsLeft: 2 });
  });

  it("waiting but no payment details (no Pochi number set): says so, never a made-up number", () => {
    expect(paymentView(order({ payment_instructions: null }), NOW)).toEqual({ kind: "details_unavailable", until: LATER });
  });

  it("the phone's clock says the time is over but the server still gives the details: keep showing them (follow the server)", () => {
    const view = paymentView(order({ reserved_until: EARLIER }), NOW);
    expect(view).toMatchObject({ kind: "waiting", pochiNumber: expect.any(String) });
  });

  it("no details and the end passed, but the server's time is not known yet: never 'time ended' from the phone's clock", () => {
    expect(paymentView(order({ reserved_until: EARLIER, payment_instructions: null }), NOW, { serverTimeKnown: false })).toEqual({ kind: "details_unavailable", until: EARLIER });
  });

  it("the time ran out but the server has not expired it yet: time ended, a late code may be sent", () => {
    expect(paymentView(order({ reserved_until: EARLIER, payment_instructions: null }), NOW)).toEqual({ kind: "ended", reason: "time", canSendCode: true, lastRejected: false });
  });

  it("a code is being checked", () => {
    expect(paymentView(order({ status: "awaiting_verification", payment_status: "awaiting_verification", payment_instructions: null }), NOW)).toEqual({ kind: "checking" });
  });

  it("paid: payment received; with a refund due as well (paid twice) both facts, never 'cancelled'", () => {
    expect(paymentView(order({ status: "confirmed", payment_status: "paid", payments: [code("paid")] }), NOW)).toEqual({ kind: "paid", extraRefund: null });
    const twice = paymentView(order({ status: "preparing", payment_status: "refund_due", payments: [code("refund_due"), code("paid")] }), NOW);
    expect(twice).toEqual({ kind: "paid", extraRefund: "due" });
    const sent = paymentView(order({ status: "delivered", payment_status: "paid", payments: [code("refunded"), code("paid")] }), NOW);
    expect(sent).toEqual({ kind: "paid", extraRefund: "sent" });
  });

  it("expired with no code: ended, a late code may be sent", () => {
    expect(paymentView(order({ status: "expired", payment_instructions: null }), NOW)).toEqual({ kind: "ended", reason: "time", canSendCode: true, lastRejected: false });
  });

  it("cancelled by the 3rd code not found (tries 0): ended for that reason", () => {
    const view = paymentView(order({ status: "cancelled", payment_status: "rejected", payments: [code("rejected")], payment_attempts_left: 0, payment_instructions: null }), NOW);
    expect(view).toEqual({ kind: "ended", reason: "not_found", canSendCode: true, lastRejected: true });
  });

  it("cancelled by staff with no code", () => {
    expect(paymentView(order({ status: "cancelled", payment_instructions: null }), NOW)).toEqual({ kind: "ended", reason: "cancelled", canSendCode: true, lastRejected: false });
  });

  it("a late code (or a code on a cancelled order) is being checked", () => {
    expect(paymentView(order({ status: "expired", payment_status: "late", payments: [code("late")], payment_instructions: null }), NOW)).toEqual({ kind: "late_checking" });
    expect(paymentView(order({ status: "cancelled", payment_status: "awaiting_verification", payments: [code("awaiting_verification")], payment_instructions: null }), NOW)).toEqual({ kind: "late_checking" });
  });

  it("refund due, then refunded, on an ended order", () => {
    expect(paymentView(order({ status: "expired", payment_status: "refund_due", payments: [code("refund_due")], payment_instructions: null }), NOW)).toEqual({ kind: "refund_due" });
    expect(paymentView(order({ status: "cancelled", payment_status: "refunded", payments: [code("refunded")], payment_instructions: null }), NOW)).toEqual({ kind: "refunded" });
  });

  it("an unknown status from a newer server shows nothing rather than guess", () => {
    expect(paymentView(order({ status: "on_hold" as Order["status"] }), NOW)).toBeNull();
  });
});

describe("paymentView: pay on delivery", () => {
  const pod = (o: Partial<Order>) => order({ payment_timing: "pay_on_delivery", reserved_until: null, payment_instructions: null, payment_attempts_left: null, status: "confirmed", ...o });

  it("an open order: pay when it arrives", () => {
    for (const status of ["confirmed", "preparing", "out_for_delivery"] as const) expect(paymentView(pod({ status }), NOW)).toEqual({ kind: "pay_on_delivery" });
  });

  it("ended before delivery with no codes: nothing to pay (never 'you haven't been charged')", () => {
    expect(paymentView(pod({ status: "cancelled" }), NOW)).toEqual({ kind: "nothing_to_pay" });
  });

  it("money found for it (paid early) is a refund due, then refunded", () => {
    expect(paymentView(pod({ status: "cancelled", payment_status: "refund_due", payments: [code("refund_due")] }), NOW)).toEqual({ kind: "refund_due" });
    expect(paymentView(pod({ status: "cancelled", payment_status: "refunded", payments: [code("refunded")] }), NOW)).toEqual({ kind: "refunded" });
  });

  it("live or delivered with a refund due (paid twice): never 'won't be delivered'; the payment and the refund are both shown", () => {
    for (const status of ["confirmed", "out_for_delivery", "delivered"] as const) {
      const view = paymentView(pod({ status, payment_status: "refund_due", payments: [code("refund_due"), code("paid")] }), NOW);
      expect(view).toEqual({ kind: "paid", extraRefund: "due" });
    }
  });

  it("paid early on an open order: shown as paid, not 'pay when it arrives'", () => {
    expect(paymentView(pod({ status: "confirmed", payment_status: "paid", payments: [code("paid")] }), NOW)).toEqual({ kind: "paid", extraRefund: null });
    expect(paymentView(pod({ status: "confirmed", payment_status: "awaiting_verification", payments: [code("awaiting_verification")] }), NOW)).toEqual({ kind: "checking" });
  });

  it("delivered: the rider's code is checked, then paid; otherwise nothing is shown", () => {
    expect(paymentView(pod({ status: "delivered", payment_status: "awaiting_verification", payments: [code("awaiting_verification")] }), NOW)).toEqual({ kind: "checking" });
    expect(paymentView(pod({ status: "delivered", payment_status: "paid", payments: [code("paid")] }), NOW)).toEqual({ kind: "paid", extraRefund: null });
    expect(paymentView(pod({ status: "delivered" }), NOW)).toBeNull();
  });
});

describe("checkMpesaCode (contract: spaces removed, capitals, 10 letters and digits)", () => {
  it("cleans and accepts", () => {
    expect(checkMpesaCode(" test 1234 ab ")).toEqual({ code: "TEST1234AB" });
  });
  it("asks for it when empty, explains when wrong", () => {
    expect(checkMpesaCode("  ")).toEqual({ error: "Enter the code from your M-Pesa message." });
    expect(checkMpesaCode("TEST123")).toEqual({ error: "The M-Pesa code has 10 letters and numbers. Check your M-Pesa message." });
    expect(checkMpesaCode("TEST-1234A")).toEqual({ error: "The M-Pesa code has 10 letters and numbers. Check your M-Pesa message." });
  });
});

describe("timeLeftWords", () => {
  it("minutes left, rounded up; less than a minute at the end; nothing once ended", () => {
    expect(timeLeftWords(LATER, NOW)).toBe("20 minutes");
    expect(timeLeftWords(LATER, Date.parse(LATER) - 61_000)).toBe("2 minutes");
    expect(timeLeftWords(LATER, Date.parse(LATER) - 60_000)).toBe("1 minute");
    expect(timeLeftWords(LATER, Date.parse(LATER) - 5_000)).toBe("less than a minute");
    expect(timeLeftWords(LATER, Date.parse(LATER))).toBeNull();
    expect(timeLeftWords("not a date", NOW)).toBeNull();
  });
});

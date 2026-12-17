import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/errors";
import type { Order, PlaceOrderBody } from "@/features/checkout/checkout-api";
import { bodySignature, isNoAnswer, outcomeUnknown, sendAttempt, startAttempt } from "@/features/checkout/place-attempt";

const BODY: PlaceOrderBody = { address: "1B4E28BA-2FA1-41D2-883F-0016D3CCA427", payment_timing: "pay_now", slot: null, expected_total_kes: 210 };
const ORDER = { reference: "SF-7K3M9QX2" } as Order;
const noAnswer = () => new ApiError({ status: 0, code: "network_error", title: "Network error", detail: "x" });
const answer = (status: number, code: ApiError["code"]) => new ApiError({ status, code, title: "t", detail: "d" });
const sleep = () => Promise.resolve();

let n = 0;
const keys = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

describe("Idempotency-Key lifecycle (C-7 client rule)", () => {
  it("each press is a new attempt with a new key", () => {
    expect(startAttempt(BODY, keys).key).not.toBe(startAttempt(BODY, keys).key);
    expect(startAttempt(BODY).key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("the signature ignores letter case and an absent slot, but not totals, payment or slot", () => {
    const base = bodySignature(BODY);
    expect(bodySignature({ ...BODY, address: BODY.address.toLowerCase() })).toBe(base);
    expect(bodySignature({ address: BODY.address, payment_timing: "pay_now", expected_total_kes: 210 })).toBe(base);
    expect(bodySignature({ ...BODY, expected_total_kes: 211 })).not.toBe(base);
    expect(bodySignature({ ...BODY, payment_timing: "pay_on_delivery" })).not.toBe(base);
    expect(bodySignature({ ...BODY, slot: "6fa459ea-ee8a-4ca4-894e-db77e160355e" })).not.toBe(base);
  });

  it("retries without an answer reuse the same key and body; an answer ends it", async () => {
    const attempt = startAttempt(BODY, keys);
    const send = vi.fn().mockRejectedValueOnce(noAnswer()).mockRejectedValueOnce(answer(504, "service_unavailable")).mockResolvedValueOnce(ORDER);
    await expect(sendAttempt(attempt, BODY, send, { sleep })).resolves.toBe(ORDER);
    expect(send).toHaveBeenCalledTimes(3);
    for (const call of send.mock.calls) expect(call).toEqual([attempt.key, BODY]);
  });

  it.each([
    [409, "price_changed"],
    [409, "out_of_stock"],
    [422, "idempotency_key_reused"],
    [400, "basket_empty"],
    [401, "not_authenticated"],
    [429, "rate_limited"],
  ] as const)("a %s %s answer is not retried", async (status, code) => {
    const send = vi.fn().mockRejectedValue(answer(status, code));
    await expect(sendAttempt(startAttempt(BODY, keys), BODY, send, { sleep })).rejects.toMatchObject({ code });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("gives up after the retry limit and reports the last error", async () => {
    const send = vi.fn().mockRejectedValue(noAnswer());
    await expect(sendAttempt(startAttempt(BODY, keys), BODY, send, { sleep, retries: 2 })).rejects.toMatchObject({ code: "network_error" });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("refuses to send a changed body with an old key", async () => {
    const attempt = startAttempt(BODY, keys);
    const send = vi.fn();
    await expect(sendAttempt(attempt, { ...BODY, expected_total_kes: 250 }, send, { sleep })).rejects.toThrow(/new attempt/);
    expect(send).not.toHaveBeenCalled();
  });

  it("only missing answers count as retryable", () => {
    expect(isNoAnswer(noAnswer())).toBe(true);
    expect(isNoAnswer(new ApiError({ status: 0, code: "timeout", title: "t", detail: "d" }))).toBe(true);
    expect(isNoAnswer(answer(409, "slot_full"))).toBe(false);
    expect(isNoAnswer(new Error("boom"))).toBe(false);
  });
});

describe("outcomeUnknown (keep the key for the next press)", () => {
  it("no answer, 5xx and unreadable answers keep the key; 4xx answers start fresh", () => {
    expect(outcomeUnknown(noAnswer())).toBe(true);
    expect(outcomeUnknown(answer(500, "server_error"))).toBe(true);
    expect(outcomeUnknown(new ApiError({ status: 201, code: "invalid_response", title: "t", detail: "d" }))).toBe(true);
    expect(outcomeUnknown(new TypeError("boom"))).toBe(true);
    expect(outcomeUnknown(answer(409, "price_changed"))).toBe(false);
    expect(outcomeUnknown(answer(422, "validation_error"))).toBe(false);
    expect(outcomeUnknown(answer(401, "not_authenticated"))).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/errors";
import type { Order } from "@/features/checkout/checkout-api";
import { forgetAttempt, keptAttempt, paymentAttempt, sendPayment } from "@/features/payments/payment-attempt";

/**
 * A lost answer never says "not paid": the same Idempotency-Key and code are sent
 * again, so a code that did reach the server comes back as a 200 replay of the
 * order instead of a refusal (contract v0.5.0 P-1, same rule as placing an order).
 */
const noAnswer = () => new ApiError({ status: 0, code: "network_error", title: "x", detail: "x" });
const answer = (status: number, code: ConstructorParameters<typeof ApiError>[0]["code"]) => new ApiError({ status, code, title: "x", detail: "x" });
const ORDER = { reference: "SF-TEST0001" } as Order;
const fastRetry = { sleep: () => Promise.resolve() };
let n = 0;
const keys = () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`;

describe("payment attempts", () => {
  it("a new code is a new key; the same code after an unknown outcome repeats the key", async () => {
    const first = paymentAttempt("SF-TEST0001", "TEST1234AB", keys);
    await expect(sendPayment(first, () => Promise.reject(noAnswer()), { retries: 0, ...fastRetry })).rejects.toThrow();
    expect(keptAttempt("SF-TEST0001")).toEqual(first);
    expect(paymentAttempt("sf-test0001", "TEST1234AB", keys).key).toBe(first.key);
    expect(paymentAttempt("SF-TEST0001", "TEST9999ZZ", keys).key).not.toBe(first.key); // another code: another key
  });

  it("retries automatically, same key, only when there is no answer; then succeeds", async () => {
    const attempt = paymentAttempt("SF-TEST0002", "TEST1234AB", keys);
    const send = vi.fn().mockRejectedValueOnce(noAnswer()).mockResolvedValueOnce(ORDER);
    await expect(sendPayment(attempt, send, fastRetry)).resolves.toBe(ORDER);
    expect(send.mock.calls.map((c) => c[0].key)).toEqual([attempt.key, attempt.key]);
    expect(keptAttempt("SF-TEST0002")).toBeUndefined(); // settled
  });

  it("an answer (409, 422) ends it at once, and the next press is a new attempt", async () => {
    const attempt = paymentAttempt("SF-TEST0003", "TEST1234AB", keys);
    const send = vi.fn().mockRejectedValue(answer(409, "mpesa_code_used"));
    await expect(sendPayment(attempt, send, fastRetry)).rejects.toMatchObject({ code: "mpesa_code_used" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(keptAttempt("SF-TEST0003")).toBeUndefined();
    expect(paymentAttempt("SF-TEST0003", "TEST1234AB", keys).key).not.toBe(attempt.key);
  });

  it("5xx or an unreadable answer: outcome unknown, the attempt is kept", async () => {
    const attempt = paymentAttempt("SF-TEST0004", "TEST1234AB", keys);
    await expect(sendPayment(attempt, () => Promise.reject(answer(500, "server_error")), fastRetry)).rejects.toThrow();
    expect(keptAttempt("SF-TEST0004")).toEqual(attempt);
  });

  it("501 not_implemented (P-1 not built yet) is a clear answer: nothing was taken, the attempt ends", async () => {
    const attempt = paymentAttempt("SF-TEST0007", "TEST1234AB", keys);
    await expect(sendPayment(attempt, () => Promise.reject(answer(501, "not_implemented")), fastRetry)).rejects.toThrow();
    expect(keptAttempt("SF-TEST0007")).toBeUndefined();
  });

  it("a 401/403/429 after an unanswered send says nothing about that send: the attempt is kept", async () => {
    const attempt = paymentAttempt("SF-TEST0005", "TEST1234AB", keys);
    const send = vi.fn().mockRejectedValueOnce(noAnswer()).mockRejectedValueOnce(answer(429, "rate_limited"));
    await expect(sendPayment(attempt, send, fastRetry)).rejects.toMatchObject({ status: 429 });
    expect(keptAttempt("SF-TEST0005")).toEqual(attempt);
    // Without an unanswered send first, a 429 recorded nothing.
    const clean = paymentAttempt("SF-TEST0006", "TEST1234AB", keys);
    await expect(sendPayment(clean, () => Promise.reject(answer(429, "rate_limited")), fastRetry)).rejects.toThrow();
    expect(keptAttempt("SF-TEST0006")).toBeUndefined();
  });

  it("forgetAttempt clears a kept attempt (the order shows the code arrived)", async () => {
    const attempt = paymentAttempt("SF-TEST0007", "TEST1234AB", keys);
    await expect(sendPayment(attempt, () => Promise.reject(noAnswer()), { retries: 0, ...fastRetry })).rejects.toThrow();
    forgetAttempt("SF-TEST0007");
    expect(keptAttempt("SF-TEST0007")).toBeUndefined();
  });
});

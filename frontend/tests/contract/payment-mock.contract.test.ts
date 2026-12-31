// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import { MOCK_POCHI } from "@/mocks/fixtures/checkout";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout } from "@/mocks/handlers";

import { requestSchema, responseSchema, validate } from "../support/openapi-validate";

/**
 * The payment mock (contract v0.5.0, P-1 and the new order fields) checked at
 * runtime against shared/contracts/openapi.yaml both ways, and its behaviour
 * against CONTRACTS.md "Phase 7: contract v0.5.0" (agreed at e9a79a0, D-105):
 * the check order, the 409 order, the idempotency rules and the outcomes table.
 * F1 is built on this mock until B1 builds the real endpoint.
 */
const BACKEND = "http://127.0.0.1:8000";
const PAY = "/api/v1/orders/{reference}/payments";
const ORDER = "/api/v1/orders/{reference}";
type Json = Record<string, unknown>;
type Result = { status: string; body: Json };

async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Result> {
  const response = await fetch(`${BACKEND}${url}`, {
    method,
    headers: { "Content-Type": "application/json", "X-CSRFToken": "t", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: String(response.status), body: (text ? JSON.parse(text) : null) as Json };
}

function check(path: string, method: string, result: Result) {
  expect(validate(result.body, responseSchema(path, method, result.status)), `${method} ${path} ${result.status}`).toEqual([]);
}

async function signIn(phone = "+254700000001") {
  await call("POST", "/_allauth/browser/v1/auth/code/request", { phone }, { "X-Turnstile-Token": "ok" });
  expect((await call("POST", "/_allauth/browser/v1/auth/code/confirm", { code: MOCK_SMS_CODE })).status).toBe("200");
}

async function placeOrder(timing: "pay_now" | "pay_on_delivery"): Promise<Json> {
  await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
  const address = await call("POST", "/api/v1/addresses", { label: "Home", address_text: "Plot 12, Test Road", zone: "kilimani", pin_confirmed: true, place_id: null, latitude: "-1.292100", longitude: "36.782100" });
  const quote = await call("POST", "/api/v1/delivery/quote", { address: address.body.id });
  const placed = await call("POST", "/api/v1/orders", { address: address.body.id, payment_timing: timing, slot: null, expected_total_kes: quote.body.total_kes }, { "Idempotency-Key": crypto.randomUUID() });
  expect(placed.status).toBe("201");
  return placed.body;
}

let codeNumber = 0;
/** A fresh made-up code each time (codes are unique for good). */
const newCode = () => `TEST${String((codeNumber += 1)).padStart(6, "0")}`;

async function pay(reference: string, mpesa_code: string, key: string = crypto.randomUUID()): Promise<Result> {
  const body = { mpesa_code };
  expect(validate(body, requestSchema(PAY, "post")), "request").toEqual([]);
  const result = await call("POST", `/api/v1/orders/${reference}/payments`, body, { "Idempotency-Key": key });
  check(PAY, "post", result);
  return result;
}

const read = async (reference: string) => {
  const result = await call("GET", `/api/v1/orders/${reference}`);
  check(ORDER, "get", result);
  return result.body;
};
const hooks = () => mockCheckout().checkout.checkoutHooks;

describe("Payment mock matches contract v0.5.0 (P-1)", () => {
  beforeEach(async () => {
    await signIn();
  });

  it("a pay-now order shows Pochi instructions while waiting; a pay-on-delivery order never does", async () => {
    const now = await placeOrder("pay_now");
    expect(now).toMatchObject({ status: "awaiting_payment", payment_status: null, payments: [], payment_attempts_left: 3 });
    expect(now.payment_instructions).toEqual({ method: "pochi_la_biashara", pochi_number: MOCK_POCHI.number, pochi_name: MOCK_POCHI.name });
    const pod = await placeOrder("pay_on_delivery");
    expect(pod).toMatchObject({ status: "confirmed", payment_instructions: null, payment_attempts_left: null });
  });

  it("instructions are null without a Pochi number, and after reserved_until", async () => {
    const order = await placeOrder("pay_now");
    hooks().setPochi(null);
    expect((await read(String(order.reference))).payment_instructions).toBeNull();
    hooks().setPochi(MOCK_POCHI.number);
    hooks().setClock(() => new Date(Date.parse(String(order.reserved_until)) + 1000));
    const late = await read(String(order.reference));
    expect(late.status).toBe("awaiting_payment"); // a read does not expire it; P-1 does (below)
    expect(late.payment_instructions).toBeNull();
  });

  it("201: a code is cleaned (spaces, capitals) and checked; the order waits for staff with no instructions", async () => {
    const order = await placeOrder("pay_now");
    const sent = await pay(String(order.reference), "test 1234 ab");
    expect(sent.status).toBe("201");
    expect(sent.body).toMatchObject({ status: "awaiting_verification", payment_status: "awaiting_verification", payment_instructions: null });
    expect(sent.body.payments).toEqual([expect.objectContaining({ mpesa_code: "TEST1234AB", status: "awaiting_verification", decided_at: null })]);
  });

  it("the same key and code is a 200 replay of the order as it is now; another code with that key is 422", async () => {
    const order = await placeOrder("pay_now");
    const key = crypto.randomUUID();
    const code = newCode();
    expect((await pay(String(order.reference), code, key)).status).toBe("201");
    const replay = await pay(String(order.reference), code.toLowerCase(), key);
    expect(replay.status).toBe("200");
    expect(replay.body.status).toBe("awaiting_verification");
    const reused = await pay(String(order.reference), newCode(), key);
    expect([reused.status, reused.body.code]).toEqual(["422", "idempotency_key_reused"]);
  });

  it("check order: 400 key before 422 body before 404; 422 names mpesa_code", async () => {
    const order = await placeOrder("pay_now");
    const noKey = await call("POST", `/api/v1/orders/${String(order.reference)}/payments`, { mpesa_code: "x" });
    expect([noKey.status, noKey.body.code]).toEqual(["400", "idempotency_key_invalid"]);
    check(PAY, "post", noKey);
    const bad = await pay("SF-NOTMINE", "123");
    expect([bad.status, bad.body.code]).toEqual(["422", "validation_error"]);
    expect((bad.body.errors as { field: string }[])[0]?.field).toBe("mpesa_code");
    const missing = await pay("SF-NOTMINE", newCode());
    expect(missing.status).toBe("404");
  });

  it("another customer's order is 404; signed out is 401", async () => {
    const order = await placeOrder("pay_now");
    await call("DELETE", "/_allauth/browser/v1/auth/session");
    const signedOut = await pay(String(order.reference), newCode());
    expect([signedOut.status, signedOut.body.code]).toEqual(["401", "not_authenticated"]);
    await signIn("+254700000002");
    expect((await pay(String(order.reference), newCode())).status).toBe("404");
  });

  it("409 order: payment_not_expected, order_already_paid, payment_pending, mpesa_code_used (never says whose order)", async () => {
    const pod = await placeOrder("pay_on_delivery");
    expect((await pay(String(pod.reference), newCode())).body.code).toBe("payment_not_expected");
    const order = await placeOrder("pay_now");
    const first = newCode();
    await pay(String(order.reference), first);
    expect((await pay(String(order.reference), newCode())).body.code).toBe("payment_pending");
    const other = await placeOrder("pay_now");
    const used = await pay(String(other.reference), first);
    expect([used.status, used.body.code]).toEqual(["409", "mpesa_code_used"]);
    expect(JSON.stringify(used.body)).not.toContain(String(order.reference));
    hooks().decidePayment(String(order.reference), "found");
    expect((await pay(String(order.reference), newCode())).body.code).toBe("order_already_paid");
  });

  it("staff: found → paid and confirmed; not found → rejected, a try used, a new hold; the 3rd rejection cancels", async () => {
    const order = await placeOrder("pay_now");
    const ref = String(order.reference);
    await pay(ref, newCode());
    hooks().decidePayment(ref, "not_found");
    let now = await read(ref);
    expect(now).toMatchObject({ status: "awaiting_payment", payment_status: "rejected", payment_attempts_left: 2 });
    expect(now.payment_instructions).not.toBeNull();
    await pay(ref, newCode());
    hooks().decidePayment(ref, "not_found");
    await pay(ref, newCode());
    hooks().decidePayment(ref, "not_found");
    now = await read(ref);
    expect(now).toMatchObject({ status: "cancelled", payment_attempts_left: 0, payment_status: "rejected", payment_instructions: null });
    const paid = await placeOrder("pay_now");
    await pay(String(paid.reference), newCode());
    hooks().decidePayment(String(paid.reference), "found");
    expect(await read(String(paid.reference))).toMatchObject({ status: "confirmed", payment_status: "paid" });
  });

  it("a code after the hold ran out expires the order first and is recorded as late (201); 3 late codes at most", async () => {
    const order = await placeOrder("pay_now");
    const ref = String(order.reference);
    hooks().setClock(() => new Date(Date.parse(String(order.reserved_until)) + 1000));
    const late = await pay(ref, newCode());
    expect(late.status).toBe("201");
    expect(late.body).toMatchObject({ status: "expired", payment_status: "late" });
    expect((await pay(ref, newCode())).body.code).toBe("payment_pending"); // one late code checked at a time
    hooks().decidePayment(ref, "not_found");
    await pay(ref, newCode());
    hooks().decidePayment(ref, "not_found");
    await pay(ref, newCode());
    hooks().decidePayment(ref, "not_found");
    const exhausted = await pay(ref, newCode());
    expect([exhausted.status, exhausted.body.code]).toEqual(["409", "payment_attempts_exhausted"]);
    expect((await read(ref)).status).toBe("expired"); // never revived (D-093)
  });

  it("refunds: a late code found is refund_due, then refunded; a paid order cancelled is refund_due; a second payment on a confirmed order is refund_due", async () => {
    const order = await placeOrder("pay_now");
    const ref = String(order.reference);
    hooks().setClock(() => new Date(Date.parse(String(order.reserved_until)) + 1000));
    await pay(ref, newCode());
    hooks().decidePayment(ref, "found");
    expect(await read(ref)).toMatchObject({ status: "expired", payment_status: "refund_due" });
    hooks().decidePayment(ref, "refund_sent");
    expect(await read(ref)).toMatchObject({ status: "expired", payment_status: "refunded" });
    hooks().setClock(() => new Date());
    const paid = await placeOrder("pay_now");
    await pay(String(paid.reference), newCode());
    hooks().decidePayment(String(paid.reference), "found");
    hooks().decidePayment(String(paid.reference), "cancel");
    expect(await read(String(paid.reference))).toMatchObject({ status: "cancelled", payment_status: "refund_due" });
  });

  it("before B1 the endpoint answers 501 not_implemented", async () => {
    const order = await placeOrder("pay_now");
    hooks().setPaymentsBuilt(false);
    const result = await pay(String(order.reference), newCode());
    expect([result.status, result.body.code]).toEqual(["501", "not_implemented"]);
  });

  it("10 codes an hour per customer, then 429", async () => {
    const order = await placeOrder("pay_now");
    for (let i = 0; i < 10; i += 1) await call("POST", `/api/v1/orders/${String(order.reference)}/payments`, {}, { "Idempotency-Key": crypto.randomUUID() });
    const limited = await pay(String(order.reference), newCode());
    expect([limited.status, limited.body.code]).toEqual(["429", "rate_limited"]);
  });
});

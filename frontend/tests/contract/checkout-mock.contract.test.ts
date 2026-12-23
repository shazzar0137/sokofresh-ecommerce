// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";

import { MOCK_GEO_FAILURE_LATITUDE } from "@/mocks/fixtures/checkout";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout, mockStore } from "@/mocks/handlers";

import { requestSchema, responseSchema, validate } from "../support/openapi-validate";

/**
 * The checkout mocks (contract v0.4.0, C-1…C-9) checked at runtime against
 * shared/contracts/openapi.yaml, both ways: every request body the tests send
 * matches the contract's request schema, and every answer (success or
 * documented error) matches its response schema. The behaviour follows
 * CONTRACTS.md "Placing an order (C-7)": the idempotency table, the order of
 * checks and the 409 precedence.
 */
const BACKEND = "http://127.0.0.1:8000";
const NAIROBI_PIN = { latitude: "-1.292100", longitude: "36.782100" };
const KIAMBU_PIN = { latitude: "-1.030000", longitude: "36.850000" };
const KAJIADO_PIN = { latitude: "-1.850000", longitude: "36.790000" };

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
  if (result.status === "204") return;
  expect(validate(result.body, responseSchema(path, method, result.status)), `${method} ${path} ${result.status}`).toEqual([]);
}

function sent(path: string, method: string, body: unknown) {
  expect(validate(body, requestSchema(path, method)), `request ${method} ${path}`).toEqual([]);
  return body;
}

async function signIn() {
  await call("POST", "/_allauth/browser/v1/auth/code/request", { phone: "+254700000001" }, { "X-Turnstile-Token": "ok" });
  const confirmed = await call("POST", "/_allauth/browser/v1/auth/code/confirm", { code: MOCK_SMS_CODE });
  expect(confirmed.status).toBe("200");
}

async function saveAddress(zone: string, pin: { latitude: string; longitude: string }, extra: Json = {}): Promise<Result> {
  const body = sent("/api/v1/addresses", "post", { label: "Home", address_text: "Plot 12, Test Road", zone, pin_confirmed: true, place_id: null, ...pin, ...extra });
  return call("POST", "/api/v1/addresses", body);
}

async function quote(address: string): Promise<Result> {
  return call("POST", "/api/v1/delivery/quote", sent("/api/v1/delivery/quote", "post", { address }));
}

async function place(key: string, body: Json): Promise<Result> {
  return call("POST", "/api/v1/orders", sent("/api/v1/orders", "post", body), { "Idempotency-Key": key });
}

const KEY_1 = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const KEY_2 = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

describe("Checkout mocks match the OpenAPI contract (v0.4.0)", () => {
  beforeEach(async () => {
    await signIn();
  });

  it("signed-out reads and writes are 401 not_authenticated", async () => {
    await call("DELETE", "/_allauth/browser/v1/auth/session");
    for (const [method, url, path] of [
      ["GET", "/api/v1/addresses", "/api/v1/addresses"],
      ["GET", "/api/v1/orders", "/api/v1/orders"],
      ["POST", "/api/v1/delivery/quote", "/api/v1/delivery/quote"],
    ] as const) {
      const result = await call(method, url, method === "POST" ? {} : undefined);
      expect(result.status).toBe("401");
      expect(result.body.code).toBe("not_authenticated");
      check(path, method.toLowerCase(), result);
    }
  });

  it("writes without the CSRF header are 403", async () => {
    const response = await fetch(`${BACKEND}/api/v1/addresses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(response.status).toBe(403);
  });

  it("addresses: save, list newest first, edit, delete, and their errors", async () => {
    const first = await saveAddress("kilimani", NAIROBI_PIN);
    expect(first.status).toBe("201");
    check("/api/v1/addresses", "post", first);
    expect(first.body.county).toBe("nairobi");
    const second = await saveAddress("ruaka", KIAMBU_PIN, { label: "Office" });
    const list = await call("GET", "/api/v1/addresses");
    check("/api/v1/addresses", "get", list);
    expect((list.body as unknown as { id: string }[]).map((a) => a.id)).toEqual([second.body.id, first.body.id]);

    const path = "/api/v1/addresses/{address_id}";
    const renamed = await call("PATCH", `/api/v1/addresses/${String(first.body.id)}`, sent(path, "patch", { landmark: "Blue gate" }));
    expect(renamed.status).toBe("200");
    check(path, "patch", renamed);
    const moveUnconfirmed = await call("PATCH", `/api/v1/addresses/${String(first.body.id)}`, sent(path, "patch", { zone: "ruaka" }));
    expect(moveUnconfirmed.status).toBe("422");
    check(path, "patch", moveUnconfirmed);
    const moved = await call("PATCH", `/api/v1/addresses/${String(first.body.id)}`, sent(path, "patch", { zone: "ruaka", pin_confirmed: true, ...KIAMBU_PIN }));
    expect(moved.status).toBe("200");
    expect((moved.body.zone as Json).slug).toBe("ruaka");

    const missing = await call("PATCH", "/api/v1/addresses/00000000-0000-4000-8000-000000000000", { label: "x" });
    expect(missing.status).toBe("404");
    check(path, "patch", missing);
    const deleted = await call("DELETE", `/api/v1/addresses/${String(second.body.id)}`);
    expect(deleted.status).toBe("204");
    expect((await call("DELETE", `/api/v1/addresses/${String(second.body.id)}`)).status).toBe("404");
  });

  it.each([
    ["pin not confirmed", "kilimani", NAIROBI_PIN, { pin_confirmed: false }, "422", "validation_error"],
    ["pin in another county", "kilimani", KIAMBU_PIN, {}, "422", "address_outside_zone"],
    ["pin outside Kenya", "kilimani", { latitude: "51.500000", longitude: "-0.120000" }, {}, "422", "address_outside_zone"],
    ["unknown zone", "mombasa", NAIROBI_PIN, {}, "422", "validation_error"],
    ["geocoding down", "kilimani", { latitude: MOCK_GEO_FAILURE_LATITUDE, longitude: "36.782100" }, {}, "503", "geo_unavailable"],
    ["text too long", "kilimani", NAIROBI_PIN, { address_text: "x".repeat(241) }, "422", "validation_error"],
  ])("address error: %s", async (_name, zone, pin, extra, status, code) => {
    const body = { label: "Home", address_text: "Plot 12", zone, pin_confirmed: true, ...pin, ...extra };
    const result = await call("POST", "/api/v1/addresses", body);
    expect(result.status).toBe(status);
    expect(result.body.code).toBe(code);
    check("/api/v1/addresses", "post", result);
  });

  it("address_outside_zone tells the pin's county (null outside our counties)", async () => {
    expect((await saveAddress("kilimani", KIAMBU_PIN)).body.pin_county).toBe("kiambu");
    expect((await saveAddress("kilimani", { latitude: "0.500000", longitude: "35.200000" })).body.pin_county).toBeNull();
  });

  it("a closed zone is 409 zone_unavailable; the 21st address is 409 address_limit", async () => {
    mockCheckout().checkout.checkoutHooks.setZoneClosed("kilimani");
    const closed = await saveAddress("kilimani", NAIROBI_PIN);
    expect([closed.status, closed.body.code]).toEqual(["409", "zone_unavailable"]);
    check("/api/v1/addresses", "post", closed);
    for (let i = 0; i < 20; i += 1) expect((await saveAddress("ruaka", KIAMBU_PIN)).status).toBe("201");
    const limit = await saveAddress("ruaka", KIAMBU_PIN);
    expect([limit.status, limit.body.code]).toEqual(["409", "address_limit"]);
  });

  it("quote: fast zone with an ETA, slot zone with 14 slots, and the free-delivery threshold", async () => {
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 2 });
    const fast = await saveAddress("kilimani", NAIROBI_PIN);
    const fastQuote = await quote(String(fast.body.id));
    expect(fastQuote.status).toBe("200");
    check("/api/v1/delivery/quote", "post", fastQuote);
    expect(fastQuote.body).toMatchObject({ mode: "fast", delivery_fee_kes: 150, has_stock_problems: false, slots: [] });
    expect(fastQuote.body.total_kes).toBe((fastQuote.body.basket_subtotal_kes as number) + 150);

    const slotted = await saveAddress("ruaka", KIAMBU_PIN);
    const slotQuote = await quote(String(slotted.body.id));
    check("/api/v1/delivery/quote", "post", slotQuote);
    expect(slotQuote.body).toMatchObject({ mode: "slots", eta_min_minutes: null, eta_max_minutes: null });
    expect(slotQuote.body.slots).toHaveLength(14);

    const freeZone = await saveAddress("kitengela", KAJIADO_PIN);
    expect((await quote(String(freeZone.body.id))).body).toMatchObject({ base_fee_kes: 0, delivery_fee_kes: 0 });

    const slots = await call("GET", "/api/v1/delivery/slots?zone=ruaka");
    check("/api/v1/delivery/slots", "get", slots);
    expect((await call("GET", "/api/v1/delivery/slots?zone=kilimani")).body).toEqual([]);
    const noZone = await call("GET", "/api/v1/delivery/slots");
    expect(noZone.status).toBe("422");
    check("/api/v1/delivery/slots", "get", noZone);
  });

  it("quote errors: empty basket, another customer's address, stock problems flagged", async () => {
    const address = await saveAddress("kilimani", NAIROBI_PIN);
    const empty = await quote(String(address.body.id));
    expect([empty.status, empty.body.code]).toEqual(["400", "basket_empty"]);
    check("/api/v1/delivery/quote", "post", empty);
    await call("POST", "/api/v1/basket/lines", { product: "tomatoes-1kg", quantity: 3 });
    const unknown = await quote("00000000-0000-4000-8000-000000000000");
    expect([unknown.status, unknown.body.code]).toEqual(["422", "validation_error"]);
    mockStore().setStock("tomatoes-1kg", 1);
    expect((await quote(String(address.body.id))).body.has_stock_problems).toBe(true);
  });

  it("places a pay-on-delivery order: 201, basket emptied, identical retry is a 200 replay", async () => {
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 2 });
    const address = await saveAddress("kilimani", NAIROBI_PIN);
    const q = await quote(String(address.body.id));
    const body = { address: address.body.id, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: q.body.total_kes };
    const placed = await place(KEY_1, body);
    expect(placed.status).toBe("201");
    check("/api/v1/orders", "post", placed);
    expect(placed.body).toMatchObject({ status: "confirmed", reserved_until: null, payment_timing: "pay_on_delivery" });
    expect(placed.body.reference).toMatch(/^SF-[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/);
    expect((await call("GET", "/api/v1/basket")).body.lines).toEqual([]);

    const replay = await place(KEY_1.toUpperCase(), body);
    expect(replay.status).toBe("200");
    expect(replay.body.reference).toBe(placed.body.reference);
    const reused = await place(KEY_1, { ...body, payment_timing: "pay_now" });
    expect([reused.status, reused.body.code]).toEqual(["422", "idempotency_key_reused"]);
    check("/api/v1/orders", "post", reused);
    const fresh = await place(KEY_2, body);
    expect([fresh.status, fresh.body.code]).toEqual(["400", "basket_empty"]);
  });

  it("pay now: awaiting_payment with reserved_until = placement + hold; a slot zone books the slot", async () => {
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
    const address = await saveAddress("ruaka", KIAMBU_PIN);
    const q = await quote(String(address.body.id));
    const slot = (q.body.slots as { id: string; is_available: boolean }[]).find((s) => s.is_available)!;
    const placed = await place(KEY_1, { address: address.body.id, payment_timing: "pay_now", slot: slot.id, expected_total_kes: q.body.total_kes });
    expect(placed.status).toBe("201");
    expect(placed.body.status).toBe("awaiting_payment");
    const held = Date.parse(String(placed.body.reserved_until)) - Date.parse(String(placed.body.placed_at));
    expect(held).toBe(30 * 60_000);
    expect((placed.body.delivery as Json).slot).not.toBeNull();

    const list = await call("GET", "/api/v1/orders");
    check("/api/v1/orders", "get", list);
    expect(list.body.count).toBe(1);
    const detail = await call("GET", `/api/v1/orders/${String(placed.body.reference).toLowerCase()}%20`);
    expect(detail.status).toBe("200");
    check("/api/v1/orders/{reference}", "get", detail);
    const other = await call("GET", "/api/v1/orders/SF-00000000");
    expect(other.status).toBe("404");
    check("/api/v1/orders/{reference}", "get", other);
    const pastEnd = await call("GET", "/api/v1/orders?page=2");
    expect(pastEnd.status).toBe("404");
  });

  it("another customer's order is 404", async () => {
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
    const address = await saveAddress("kilimani", NAIROBI_PIN);
    const q = await quote(String(address.body.id));
    const placed = await place(KEY_1, { address: address.body.id, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: q.body.total_kes });
    await call("DELETE", "/_allauth/browser/v1/auth/session");
    await call("POST", "/_allauth/browser/v1/auth/code/request", { phone: "+254700000002" }, { "X-Turnstile-Token": "ok" });
    await call("POST", "/_allauth/browser/v1/auth/code/confirm", { code: MOCK_SMS_CODE });
    expect((await call("GET", `/api/v1/orders/${String(placed.body.reference)}`)).status).toBe("404");
    expect((await call("GET", "/api/v1/orders")).body.count).toBe(0);
  });

  it("v0.4.1 quote order: unknown address → basket_empty → address_outside_zone (+pin_county) → zone_unavailable", async () => {
    const address = String((await saveAddress("kilimani", NAIROBI_PIN)).body.id);
    const unknown = await quote("00000000-0000-4000-8000-000000000000");
    expect([unknown.status, unknown.body.code]).toEqual(["422", "validation_error"]); // before basket_empty
    mockCheckout().checkout.checkoutHooks.movePin(address, KIAMBU_PIN.latitude, KIAMBU_PIN.longitude);
    const empty = await quote(address);
    expect([empty.status, empty.body.code]).toEqual(["400", "basket_empty"]);
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
    mockCheckout().checkout.checkoutHooks.setZoneClosed("kilimani");
    const outside = await quote(address);
    expect([outside.status, outside.body.code, outside.body.pin_county]).toEqual(["422", "address_outside_zone", "kiambu"]);
    check("/api/v1/delivery/quote", "post", outside);
    mockCheckout().checkout.checkoutHooks.movePin(address, NAIROBI_PIN.latitude, NAIROBI_PIN.longitude);
    const closed = await quote(address);
    expect([closed.status, closed.body.code]).toEqual(["409", "zone_unavailable"]);
    check("/api/v1/delivery/quote", "post", closed);
  });

  it("v0.4.1 open-order cap: 409 too_many_open_orders (limit, open_orders, totals) first among the 409s; finished orders don't count", async () => {
    const address = String((await saveAddress("kilimani", NAIROBI_PIN)).body.id);
    const placeOne = async (key: string, timing = "pay_on_delivery") => {
      await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
      const total = (await quote(address)).body.total_kes;
      return place(key, { address, payment_timing: timing, slot: null, expected_total_kes: total });
    };
    mockCheckout().checkout.checkoutHooks.setMaxOpenOrders(2);
    const first = await placeOne(crypto.randomUUID());
    await placeOne(crypto.randomUUID(), "pay_now");
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
    const lastTotal = (await quote(address)).body.total_kes;
    mockCheckout().checkout.checkoutHooks.setZoneClosed("kilimani"); // the cap is reported before zone_unavailable
    const third = await place(crypto.randomUUID(), { address, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: lastTotal });
    expect([third.status, third.body.code, third.body.limit, third.body.open_orders]).toEqual(["409", "too_many_open_orders", 2, 2]);
    expect(third.body.totals).toMatchObject({ delivery_fee_kes: null, total_kes: null });
    check("/api/v1/orders", "post", third);
    expect((await call("GET", "/api/v1/basket")).body.lines).toHaveLength(1); // basket unchanged
    mockCheckout().checkout.checkoutHooks.setZoneClosed("kilimani", false);
    mockCheckout().checkout.checkoutHooks.setOrderStatus(String(first.body.reference), "delivered");
    const total = (await quote(address)).body.total_kes;
    expect((await place(crypto.randomUUID(), { address, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: total })).status).toBe("201");
  });

  it("an overdue pay-now hold is not an open order", async () => {
    const address = String((await saveAddress("kilimani", NAIROBI_PIN)).body.id);
    mockCheckout().checkout.checkoutHooks.setMaxOpenOrders(1);
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
    let total = (await quote(address)).body.total_kes;
    expect((await place(crypto.randomUUID(), { address, payment_timing: "pay_now", slot: null, expected_total_kes: total })).status).toBe("201");
    mockCheckout().checkout.checkoutHooks.setClock(() => new Date(Date.now() + 31 * 60_000));
    await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 1 });
    total = (await quote(address)).body.total_kes;
    expect((await place(crypto.randomUUID(), { address, payment_timing: "pay_now", slot: null, expected_total_kes: total })).status).toBe("201");
  });

  describe("placement errors, in the contract's order", () => {
    let address: string;
    let total: number;
    let slotAddress: string;
    let slotId: string;
    beforeEach(async () => {
      await call("POST", "/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 2 });
      address = String((await saveAddress("kilimani", NAIROBI_PIN)).body.id);
      total = (await quote(address)).body.total_kes as number;
      slotAddress = String((await saveAddress("ruaka", KIAMBU_PIN)).body.id);
      slotId = ((await quote(slotAddress)).body.slots as { id: string; is_available: boolean }[]).find((s) => s.is_available)!.id;
    });
    const expectProblem = (result: Result, status: string, code: string) => {
      expect([result.status, result.body.code]).toEqual([status, code]);
      check("/api/v1/orders", "post", result);
    };

    it("400 idempotency_key_invalid (missing or not a UUID)", async () => {
      const body = { address, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: total };
      expectProblem(await call("POST", "/api/v1/orders", body), "400", "idempotency_key_invalid");
      expectProblem(await place("not-a-uuid", body), "400", "idempotency_key_invalid");
    });

    it("422 validation_error: bad body, another customer's address, missing or foreign slot", async () => {
      expectProblem(await call("POST", "/api/v1/orders", { address, payment_timing: "later", expected_total_kes: -1 }, { "Idempotency-Key": KEY_1 }), "422", "validation_error");
      expectProblem(await place(KEY_1, { address: "00000000-0000-4000-8000-000000000000", payment_timing: "pay_now", slot: null, expected_total_kes: total }), "422", "validation_error");
      expectProblem(await place(KEY_1, { address: slotAddress, payment_timing: "pay_now", slot: null, expected_total_kes: total }), "422", "validation_error");
      expectProblem(await place(KEY_1, { address, payment_timing: "pay_now", slot: slotId, expected_total_kes: total }), "422", "validation_error");
    });

    it("409 zone_unavailable carries totals with a null fee and total", async () => {
      mockCheckout().checkout.checkoutHooks.setZoneClosed("kilimani");
      const result = await place(KEY_1, { address, payment_timing: "pay_now", slot: null, expected_total_kes: total });
      expectProblem(result, "409", "zone_unavailable");
      expect(result.body.totals).toMatchObject({ delivery_fee_kes: null, total_kes: null });
    });

    it("409 payment_timing_unavailable before out_of_stock", async () => {
      mockCheckout().settings.allow_pay_now = false;
      mockStore().setStock("sukuma-wiki", 0);
      expectProblem(await place(KEY_1, { address, payment_timing: "pay_now", slot: null, expected_total_kes: total }), "409", "payment_timing_unavailable");
    });

    it("409 out_of_stock lists the lines (exact number only where D-079 allows)", async () => {
      mockStore().setStock("sukuma-wiki", 1);
      const result = await place(KEY_1, { address, payment_timing: "pay_now", slot: null, expected_total_kes: total });
      expectProblem(result, "409", "out_of_stock");
      expect(result.body.lines).toEqual([expect.objectContaining({ slug: "sukuma-wiki", requested_quantity: 2, available_quantity: 1 })]);
      expect((await call("GET", "/api/v1/basket")).body.lines).toHaveLength(1); // nothing changed
    });

    it("409 slot_full, then slot_unavailable past the cut-off", async () => {
      const slotTotal = (await quote(slotAddress)).body.total_kes;
      mockCheckout().checkout.checkoutHooks.setSlotFull(slotId);
      expectProblem(await place(KEY_1, { address: slotAddress, payment_timing: "pay_now", slot: slotId, expected_total_kes: slotTotal }), "409", "slot_full");
      mockCheckout().checkout.checkoutHooks.setSlotFull(slotId, false);
      const { checkoutHooks } = mockCheckout().checkout;
      const slots = (await quote(slotAddress)).body.slots as { id: string; cutoff_at: string }[];
      const target = slots.find((s) => s.id === slotId)!;
      checkoutHooks.setClock(() => new Date(Date.parse(target.cutoff_at) + 60_000));
      expectProblem(await place(KEY_1, { address: slotAddress, payment_timing: "pay_now", slot: slotId, expected_total_kes: slotTotal }), "409", "slot_unavailable");
    });

    it("409 price_changed for any difference; the same key may then be sent again", async () => {
      const higher = await place(KEY_1, { address, payment_timing: "pay_now", slot: null, expected_total_kes: total + 1 });
      expectProblem(higher, "409", "price_changed");
      expect((higher.body.totals as Json).total_kes).toBe(total);
      expectProblem(await place(KEY_1, { address, payment_timing: "pay_now", slot: null, expected_total_kes: total - 1 }), "409", "price_changed");
      expect((await place(KEY_1, { address, payment_timing: "pay_now", slot: null, expected_total_kes: total })).status).toBe("201");
    });
  });
});

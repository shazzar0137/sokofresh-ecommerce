import type { components } from "../../api/schema";

/**
 * Checkout endpoints of contract v0.4.0 (C-1…C-9) on the in-memory mock store,
 * following shared/documentation/CONTRACTS.md "Phase 6: contract v0.4.0":
 * the order of checks at placement, the idempotency table, the 409 precedence
 * and the totals rule. Used by MSW (unit and component tests) and by the
 * Playwright stub backend, through createMockStore.
 *
 * The pin check copies the backend's FakeGeoService boxes (county only; the
 * fast-zone radius needs the dispatch point, which the public API does not
 * expose, so the mock leaves it out).
 */

type S = components["schemas"];
type Problem = S["ProblemDetail"];
type Kind = "product" | "meal_kit";

export interface MockResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface CheckoutLine {
  id: string;
  kind: Kind;
  slug: string;
  quantity: number;
}

/** What the checkout mock needs from the basket store. */
export interface CheckoutDeps {
  /** The signed-in customer's key, or null. */
  customer(sid: string): string | null;
  lines(sid: string): CheckoutLine[];
  clearBasket(sid: string): void;
  zones(): readonly S["DeliveryZone"][];
  settings(): { allow_pay_now: boolean; allow_pay_on_delivery: boolean; payment_hold_minutes: number; free_delivery_threshold_kes: number | null };
  priceOf(kind: Kind, slug: string): number;
  kitSaving(slug: string): number;
  /** Whether the line can be supplied in full, serving earlier lines first. */
  canSupply(sid: string, line: CheckoutLine): boolean;
  /** The exact number available for the line where D-079 allows it, else null. */
  availableFor(sid: string, line: CheckoutLine): number | null;
  names(kind: Kind, slug: string): { name_en: string; name_sw: string | null };
  parts(kind: Kind, slug: string): S["OrderLinePart"][];
  reserve(lines: CheckoutLine[]): void;
}

export const MAX_ADDRESSES = 20;
const NO_STORE = { "Cache-Control": "private, no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL = /^-?\d{0,3}(?:\.\d{0,6})?$/;
const SLUG = /^[-a-zA-Z0-9_]+$/;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The backend's FakeGeoService boxes: county, min lat, max lat, min lng, max lng (Nairobi first). */
const BOXES = [
  ["nairobi", -1.45, -1.16, 36.66, 37.1],
  ["kiambu", -1.3, -0.75, 36.45, 37.2],
  ["machakos", -1.9, -0.75, 37.0, 37.75],
  ["kajiado", -3.2, -1.4, 36.1, 37.9],
] as const;
const KENYA = [-4.75, 5.05, 33.9, 41.95] as const;

/** A pin in this latitude band makes the mock answer 503 geo_unavailable (tests only). */
export const MOCK_GEO_FAILURE_LATITUDE = "-1.999999";

export function mockPinCounty(lat: number, lng: number): S["DeliveryCountyEnum"] | null {
  const [lo, hi, west, east] = KENYA;
  if (!(lo <= lat && lat <= hi && west <= lng && lng <= east)) return null;
  for (const [county, minLat, maxLat, minLng, maxLng] of BOXES) {
    if (minLat <= lat && lat <= maxLat && minLng <= lng && lng <= maxLng) return county;
  }
  return null;
}

type AddressState = { -readonly [K in keyof S["Address"]]: S["Address"][K] };

interface OrderState {
  owner: string;
  order: S["Order"];
}

interface CustomerState {
  addresses: AddressState[];
  /** Idempotency key (lower case) → the request hash and the order it placed. */
  keys: Map<string, { hash: string; reference: string }>;
  /** P-1 Idempotency keys (lower case, a separate set) → the order and cleaned code they recorded. */
  paymentKeys: Map<string, { reference: string; code: string }>;
  /** Times of this customer's P-1 requests in the last hour (10 per hour, PD-5). */
  paymentRequests: number[];
}

/** Staff actions in Django admin (contract v0.5.0 outcomes table), for tests. */
export type StaffDecision = "found" | "not_found" | "wrong_amount" | "refund_sent" | "cancel";

/** Test values for the store's Pochi la Biashara setting (made up; never a real number). */
export const MOCK_POCHI = { number: "0700000999", name: "SokoFresh Test Shop" } as const;

function problem(status: number, code: Problem["code"], title: string, extra: Partial<Problem> = {}): MockResponse {
  const body: Problem = { type: "about:blank", title, status, detail: title, code, errors: [], ...extra };
  return { status, body, headers: { "Content-Type": "application/problem+json" } };
}

function fieldError(field: string, message: string, code = "invalid"): MockResponse {
  return problem(422, "validation_error", "Invalid input", { errors: [{ field, code, message }] });
}

function record(body: unknown): Record<string, unknown> | null {
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

function nairobiIso(date: Date): string {
  const shifted = new Date(date.getTime() + 3 * 3600_000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, "+03:00");
}

function newReference(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `SF-${[...bytes].map((b) => CROCKFORD[b % 32]).join("")}`;
}

/** Deterministic slot id: zone index, calendar day (days since 1970) and slot of the day, so it stays the same as the clock moves. */
function slotId(zoneIndex: number, day: number, part: number): string {
  const tail = `${zoneIndex.toString(16).padStart(4, "0")}${day.toString(16).padStart(4, "0")}${part.toString(16).padStart(4, "0")}`;
  return `5107a000-0000-4000-8000-${tail}`;
}

export function createCheckoutMock(deps: CheckoutDeps) {
  const customers = new Map<string, CustomerState>();
  const orders = new Map<string, OrderState>();
  /** Test hooks. */
  const fullSlots = new Set<string>();
  const closedZones = new Set<string>();
  /** Store setting `max_open_orders` (D-098/D-099; default 5, 1–20; not in store-settings). */
  let maxOpenOrders = 5;
  let now = (): Date => new Date();
  /** The store's Pochi setting (superuser only on the real backend); null number = not set. */
  let pochi: { number: string | null; name: string } = { ...MOCK_POCHI };
  /** False: answer P-1 with 501, as the backend does before Phase 7 B1. */
  let paymentsBuilt = true;
  /** Every code ever recorded, rejected ones included: unique for good (plan §5). */
  const usedCodes = new Set<string>();
  /** Late codes per ended order (at most 3, PD-5). */
  const lateCounts = new Map<string, number>();

  const PAYMENT_ORDER: S["PaymentStatusEnum"][] = ["refund_due", "paid", "awaiting_verification", "late", "refunded", "rejected"];

  /** Order-level payment status: the first of PAYMENT_ORDER any of its codes has (v0.5.0). */
  function refreshPaymentStatus(order: S["Order"]) {
    order.payment_status = PAYMENT_ORDER.find((status) => order.payments.some((p) => p.status === status)) ?? null;
  }

  function moveTo(order: S["Order"], status: S["OrderStatusEnum"]) {
    order.status = status;
    order.history.push({ status, changed_at: nairobiIso(now()) });
  }

  /** An overdue pay-now hold is expired first (D-098) before a code is looked at. */
  function expireIfOverdue(order: S["Order"]) {
    if (order.status === "awaiting_payment" && order.reserved_until !== null && new Date(order.reserved_until) <= now()) moveTo(order, "expired");
  }

  /** The order as the API shows it now: instructions only while awaiting_payment, before reserved_until, with a Pochi number set. */
  function present(order: S["Order"]): S["Order"] {
    const open = order.payment_timing === "pay_now" && order.status === "awaiting_payment" && order.reserved_until !== null && new Date(order.reserved_until) > now();
    return {
      ...order,
      payments: [...order.payments],
      payment_instructions: open && pochi.number ? { method: "pochi_la_biashara", pochi_number: pochi.number, pochi_name: pochi.name } : null,
    };
  }

  function customerState(key: string): CustomerState {
    let state = customers.get(key);
    if (!state) {
      state = { addresses: [], keys: new Map(), paymentKeys: new Map(), paymentRequests: [] };
      customers.set(key, state);
    }
    return state;
  }

  function activeZone(slug: string): S["DeliveryZone"] | undefined {
    return closedZones.has(slug) ? undefined : deps.zones().find((z) => z.slug === slug);
  }

  function zoneRef(zone: S["DeliveryZone"]): S["ZoneRef"] {
    return { slug: zone.slug, name: zone.name, county: zone.county, mode: zone.mode };
  }

  /** The next 7 days' slots of a slot zone: 09:00–12:00 and 14:00–17:00 Nairobi time, cut-off 2 hours before. */
  function slotsFor(zone: S["DeliveryZone"]): S["DeliverySlot"][] {
    if (zone.mode !== "slots") return [];
    const zoneIndex = deps.zones().findIndex((z) => z.slug === zone.slug);
    const current = now();
    const today = new Date(current.getTime() + 3 * 3600_000); // Nairobi calendar day
    const slots: S["DeliverySlot"][] = [];
    for (let day = 0; day < 7; day += 1) {
      const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + day) - 3 * 3600_000;
      [9, 14].forEach((hour, part) => {
        const startsAt = new Date(base + hour * 3600_000);
        const id = slotId(zoneIndex, Math.round((base + 3 * 3600_000) / 86_400_000), part);
        const cutoff = new Date(startsAt.getTime() - 2 * 3600_000);
        slots.push({
          id,
          date: nairobiIso(startsAt).slice(0, 10),
          starts_at: nairobiIso(startsAt),
          ends_at: nairobiIso(new Date(startsAt.getTime() + 3 * 3600_000)),
          cutoff_at: nairobiIso(cutoff),
          is_available: cutoff > current && !fullSlots.has(id),
        });
      });
    }
    return slots;
  }

  function totals(sid: string, zone: S["DeliveryZone"] | undefined): S["OrderTotals"] {
    const lines = deps.lines(sid);
    const subtotal = lines.reduce((sum, l) => sum + deps.priceOf(l.kind, l.slug) * l.quantity, 0);
    const kitSavings = lines.reduce((sum, l) => sum + (l.kind === "meal_kit" ? deps.kitSaving(l.slug) * l.quantity : 0), 0);
    const threshold = zone ? (zone.free_delivery_threshold_kes ?? deps.settings().free_delivery_threshold_kes) : null;
    const fee = zone ? (threshold !== null && subtotal >= threshold ? 0 : zone.fee_kes) : 0;
    return { subtotal_kes: subtotal, kit_savings_kes: kitSavings, delivery_fee_kes: fee, total_kes: subtotal + fee };
  }

  function stockProblems(sid: string): S["OutOfStockLine"][] {
    return deps
      .lines(sid)
      .filter((line) => !deps.canSupply(sid, line))
      .map((line) => ({
        line_id: line.id,
        kind: line.kind,
        slug: line.slug,
        ...deps.names(line.kind, line.slug),
        requested_quantity: line.quantity,
        available_quantity: deps.availableFor(sid, line),
      }));
  }

  /** Validates an address body; `partial` for PATCH. Returns the cleaned fields or a 422. */
  function readAddress(body: unknown, partial: boolean): Partial<S["AddressWriteRequest"]> | MockResponse {
    const input = record(body);
    if (!input) return problem(422, "validation_error", "Invalid input", { errors: [{ field: null, code: "invalid", message: "Expected an object." }] });
    const out: Partial<S["AddressWriteRequest"]> = {};
    const text = (name: "label" | "address_text" | "landmark", max: number, min = 0) => {
      const value = input[name];
      if (value === undefined) return partial || name !== "address_text" ? null : fieldError(name, "This field is required.", "required");
      if (typeof value !== "string" || value.trim().length < min || value.length > max) return fieldError(name, "Enter a valid value.");
      out[name] = value.trim();
      return null;
    };
    const checks = [text("label", 40), text("address_text", 240, 1), text("landmark", 240)];
    for (const name of ["latitude", "longitude"] as const) {
      const value = input[name];
      if (value === undefined) {
        if (!partial) checks.push(fieldError(name, "This field is required.", "required"));
      } else if (typeof value !== "string" || !DECIMAL.test(value) || value === "" || value === "-") checks.push(fieldError(name, "Enter a number."));
      else out[name] = value;
    }
    if (input.place_id !== undefined) {
      const value = input.place_id;
      if (value !== null && (typeof value !== "string" || value.length < 1 || value.length > 300)) checks.push(fieldError("place_id", "Enter a valid value."));
      else out.place_id = value;
    }
    if (input.zone === undefined) {
      if (!partial) checks.push(fieldError("zone", "This field is required.", "required"));
    } else if (typeof input.zone !== "string" || !SLUG.test(input.zone) || input.zone.length > 80) checks.push(fieldError("zone", "Enter a valid value."));
    else out.zone = input.zone;
    if (input.pin_confirmed === undefined) {
      if (!partial) checks.push(fieldError("pin_confirmed", "This field is required.", "required"));
    } else if (typeof input.pin_confirmed !== "boolean") checks.push(fieldError("pin_confirmed", "Must be a boolean."));
    else out.pin_confirmed = input.pin_confirmed;
    const failed = checks.find((c): c is MockResponse => c !== null);
    return failed ?? out;
  }

  /** The A-4 pin check: confirmed, the zone active, the pin's county the zone's. */
  function checkPin(fields: { latitude: string; longitude: string; zone: string; pin_confirmed?: boolean }): MockResponse | S["DeliveryZone"] {
    if (fields.pin_confirmed !== true) return fieldError("pin_confirmed", "Confirm the pin on the map.");
    const zone = activeZone(fields.zone);
    if (!zone) {
      const exists = deps.zones().some((z) => z.slug === fields.zone);
      return exists ? problem(409, "zone_unavailable", "Zone unavailable") : fieldError("zone", "Choose an active delivery area.");
    }
    if (fields.latitude === MOCK_GEO_FAILURE_LATITUDE) return problem(503, "geo_unavailable", "Maps service unavailable", { errors: [] });
    const county = mockPinCounty(Number(fields.latitude), Number(fields.longitude));
    if (county !== zone.county) return problem(422, "address_outside_zone", "Pin outside the zone", { pin_county: county });
    return zone;
  }

  /** The saved pin re-checked against its zone's county, as at placement (CD-10). */
  function pinOutsideZone(address: AddressState): MockResponse | null {
    const configured = deps.zones().find((z) => z.slug === address.zone.slug);
    const county = mockPinCounty(Number(address.latitude), Number(address.longitude));
    if (!configured || county === configured.county) return null;
    return problem(422, "address_outside_zone", "Pin outside the zone", { pin_county: county });
  }

  /** Open = awaiting payment and not yet overdue, confirmed, preparing, out for delivery (D-099). */
  function openOrderCount(owner: string): number {
    const current = now();
    return [...orders.values()].filter(({ owner: who, order }) => {
      if (who !== owner) return false;
      if (order.status === "awaiting_payment") return order.reserved_until !== null && new Date(order.reserved_until) > current;
      return order.status === "confirmed" || order.status === "preparing" || order.status === "out_for_delivery";
    }).length;
  }

  function signedIn(sid: string): string | MockResponse {
    return deps.customer(sid) ?? problem(401, "not_authenticated", "Authentication credentials were not provided.");
  }

  function canonicalHash(body: { address: string; expected_total_kes: number; payment_timing: string; slot: string | null }): string {
    const sorted = { address: body.address.toLowerCase(), expected_total_kes: body.expected_total_kes, payment_timing: body.payment_timing, slot: body.slot?.toLowerCase() ?? null };
    return JSON.stringify(sorted); // the backend hashes this string; equality is all the mock needs
  }

  return {
    /** Test hooks. */
    checkoutHooks: {
      setSlotFull(id: string, full = true) {
        if (full) fullSlots.add(id);
        else fullSlots.delete(id);
      },
      setZoneClosed(slug: string, closed = true) {
        if (closed) closedZones.add(slug);
        else closedZones.delete(slug);
      },
      /** Moves a saved pin without the save-time check (as if the area's boundary changed later). */
      movePin(id: string, latitude: string, longitude: string) {
        for (const state of customers.values()) {
          const address = state.addresses.find((a) => a.id === id);
          if (address) Object.assign(address, { latitude, longitude });
        }
      },
      setMaxOpenOrders(limit: number) {
        maxOpenOrders = limit;
      },
      setClock(clock: () => Date) {
        now = clock;
      },
      /** Moves an order on (staff actions, Phase 7 payment): appends to its history. */
      setOrderStatus(reference: string, status: S["OrderStatusEnum"]) {
        const found = orders.get(reference);
        if (!found) return;
        found.order.status = status;
        found.order.history.push({ status, changed_at: nairobiIso(now()) });
      },
      /** The store's Pochi setting; a null number means not set (instructions become null). */
      setPochi(number: string | null, name: string = MOCK_POCHI.name) {
        pochi = { number, name };
      },
      /** false: P-1 answers 501 not_implemented, as before Phase 7 B1. */
      setPaymentsBuilt(built: boolean) {
        paymentsBuilt = built;
      },
      /**
       * A staff decision on the code being checked (newest awaiting_verification or
       * late code), or on the order, as in the contract's outcomes table.
       */
      decidePayment(reference: string, decision: StaffDecision) {
        const found = orders.get(reference.trim().toUpperCase());
        if (!found) return;
        const { order } = found;
        const stamp = nairobiIso(now());
        const checked = order.payments.find((p) => p.status === "awaiting_verification" || p.status === "late");
        const ended = order.status === "expired" || order.status === "cancelled";
        const alreadyPaid = order.payments.some((p) => p.status === "paid");
        if (decision === "found" && checked) {
          const late = checked.status === "late" || ended;
          checked.status = late || alreadyPaid ? "refund_due" : "paid";
          checked.decided_at = stamp;
          if (checked.status === "paid") moveTo(order, "confirmed");
        } else if (decision === "not_found" && checked) {
          const wasLate = checked.status === "late";
          checked.status = "rejected";
          checked.decided_at = stamp;
          if (!wasLate && !ended && order.payment_attempts_left !== null) {
            order.payment_attempts_left = Math.max(0, order.payment_attempts_left - 1);
            if (order.payment_attempts_left === 0) moveTo(order, "cancelled"); // the 3rd rejection cancels it (PD-9)
            else {
              order.reserved_until = nairobiIso(new Date(now().getTime() + deps.settings().payment_hold_minutes * 60_000));
              moveTo(order, "awaiting_payment");
            }
          }
        } else if (decision === "wrong_amount" && checked) {
          checked.status = "refund_due";
          checked.decided_at = stamp;
          if (!ended) moveTo(order, "cancelled");
        } else if (decision === "refund_sent") {
          const due = order.payments.find((p) => p.status === "refund_due");
          if (due) Object.assign(due, { status: "refunded", decided_at: stamp });
        } else if (decision === "cancel" && !ended) {
          for (const payment of order.payments) if (payment.status === "paid") Object.assign(payment, { status: "refund_due", decided_at: stamp });
          moveTo(order, "cancelled");
        }
        refreshPaymentStatus(order);
      },
    },

    listAddresses(sid: string): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      return { status: 200, body: [...customerState(key).addresses].reverse(), headers: NO_STORE };
    },

    createAddress(sid: string, body: unknown): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const fields = readAddress(body, false);
      if ("status" in fields) return fields;
      const state = customerState(key);
      const pin = checkPin(fields as Required<Pick<S["AddressWriteRequest"], "latitude" | "longitude" | "zone">> & { pin_confirmed?: boolean });
      if ("status" in pin) return pin;
      if (state.addresses.length >= MAX_ADDRESSES) return problem(409, "address_limit", "Address limit reached");
      const stamp = nairobiIso(now());
      const address: AddressState = {
        id: crypto.randomUUID(),
        label: fields.label ?? "",
        address_text: fields.address_text as string,
        landmark: fields.landmark ?? "",
        latitude: fields.latitude as string,
        longitude: fields.longitude as string,
        place_id: fields.place_id ?? null,
        zone: zoneRef(pin),
        county: pin.county,
        created_at: stamp,
        updated_at: stamp,
      };
      state.addresses.push(address);
      return { status: 201, body: address, headers: NO_STORE };
    },

    updateAddress(sid: string, id: string, body: unknown): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const address = customerState(key).addresses.find((a) => a.id === id);
      if (!address) return problem(404, "not_found", "Not found.");
      const fields = readAddress(body, true);
      if ("status" in fields) return fields;
      const moves = fields.latitude !== undefined || fields.longitude !== undefined || fields.zone !== undefined;
      let zone: S["DeliveryZone"] | undefined;
      if (moves) {
        const pin = checkPin({
          latitude: fields.latitude ?? address.latitude,
          longitude: fields.longitude ?? address.longitude,
          zone: fields.zone ?? address.zone.slug,
          ...(fields.pin_confirmed === undefined ? {} : { pin_confirmed: fields.pin_confirmed }),
        });
        if ("status" in pin) return pin;
        zone = pin;
      }
      if (fields.label !== undefined) address.label = fields.label;
      if (fields.address_text !== undefined) address.address_text = fields.address_text;
      if (fields.landmark !== undefined) address.landmark = fields.landmark;
      if (fields.place_id !== undefined) address.place_id = fields.place_id ?? null;
      if (fields.latitude !== undefined) address.latitude = fields.latitude;
      if (fields.longitude !== undefined) address.longitude = fields.longitude;
      if (zone) {
        address.zone = zoneRef(zone);
        address.county = zone.county;
      }
      address.updated_at = nairobiIso(now());
      return { status: 200, body: address, headers: NO_STORE };
    },

    deleteAddress(sid: string, id: string): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const state = customerState(key);
      const index = state.addresses.findIndex((a) => a.id === id);
      if (index < 0) return problem(404, "not_found", "Not found.");
      state.addresses.splice(index, 1);
      return { status: 204, body: null };
    },

    quote(sid: string, body: unknown): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const id = record(body)?.address;
      const address = typeof id === "string" ? customerState(key).addresses.find((a) => a.id === id) : undefined;
      // C-5 order (v0.4.1): address → basket_empty → address_outside_zone (CD-10) → zone_unavailable.
      if (!address) return fieldError("address", "Choose one of your saved addresses.");
      if (deps.lines(sid).length === 0) return problem(400, "basket_empty", "Basket empty");
      const outside = pinOutsideZone(address);
      if (outside) return outside;
      const zone = activeZone(address.zone.slug);
      if (!zone) return problem(409, "zone_unavailable", "Zone unavailable");
      const t = totals(sid, zone);
      const threshold = zone.free_delivery_threshold_kes ?? deps.settings().free_delivery_threshold_kes;
      const quote: S["DeliveryQuote"] = {
        zone: zoneRef(zone),
        mode: zone.mode,
        basket_subtotal_kes: t.subtotal_kes,
        has_stock_problems: stockProblems(sid).length > 0,
        base_fee_kes: zone.fee_kes,
        free_delivery_threshold_kes: threshold,
        delivery_fee_kes: t.delivery_fee_kes,
        total_kes: t.total_kes,
        eta_min_minutes: zone.mode === "fast" ? zone.eta_min_minutes : null,
        eta_max_minutes: zone.mode === "fast" ? zone.eta_max_minutes : null,
        slots: slotsFor(zone),
      };
      return { status: 200, body: quote, headers: NO_STORE };
    },

    slots(sid: string, zoneSlug: string | null): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const zone = zoneSlug ? activeZone(zoneSlug) : undefined;
      if (!zone) return fieldError("zone", "Choose an active delivery area.");
      return { status: 200, body: slotsFor(zone), headers: NO_STORE };
    },

    placeOrder(sid: string, idempotencyKey: string | null, body: unknown): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      if (!idempotencyKey || !UUID.test(idempotencyKey.trim())) return problem(400, "idempotency_key_invalid", "Idempotency-Key missing or invalid");
      const input = record(body);
      const errors: S["FieldError"][] = [];
      if (!input) errors.push({ field: null, code: "invalid", message: "Expected an object." });
      else {
        if (typeof input.address !== "string" || !UUID.test(input.address)) errors.push({ field: "address", code: "invalid", message: "Must be a valid UUID." });
        if (input.payment_timing !== "pay_now" && input.payment_timing !== "pay_on_delivery") errors.push({ field: "payment_timing", code: "invalid_choice", message: "Not a valid choice." });
        if (input.slot !== undefined && input.slot !== null && (typeof input.slot !== "string" || !UUID.test(input.slot))) errors.push({ field: "slot", code: "invalid", message: "Must be a valid UUID." });
        if (typeof input.expected_total_kes !== "number" || !Number.isInteger(input.expected_total_kes) || input.expected_total_kes < 0) {
          errors.push({ field: "expected_total_kes", code: "invalid", message: "A whole number is required." });
        }
      }
      if (errors.length > 0) return problem(422, "validation_error", "Invalid input", { errors });
      const request = {
        address: input!.address as string,
        payment_timing: input!.payment_timing as S["PaymentTimingEnum"],
        slot: (input!.slot as string | null | undefined) ?? null,
        expected_total_kes: input!.expected_total_kes as number,
      };
      const state = customerState(key);
      const hash = canonicalHash(request);
      const seen = state.keys.get(idempotencyKey.trim().toLowerCase());
      if (seen) {
        if (seen.hash !== hash) return problem(422, "idempotency_key_reused", "Idempotency-Key already used for another request");
        return { status: 200, body: present(orders.get(seen.reference)!.order), headers: NO_STORE };
      }
      if (deps.lines(sid).length === 0) return problem(400, "basket_empty", "Basket empty");
      const address = state.addresses.find((a) => a.id === request.address.toLowerCase());
      if (!address) return fieldError("address", "Choose one of your saved addresses.");
      const configured = deps.zones().find((z) => z.slug === address.zone.slug);
      if (configured?.mode === "slots") {
        if (!request.slot) return fieldError("slot", "Choose a delivery slot.", "required");
        if (!slotsFor(configured).some((s) => s.id === request.slot!.toLowerCase())) return fieldError("slot", "Choose a slot of this delivery area.");
      } else if (request.slot) return fieldError("slot", "This delivery area has no slots.");
      const outside = pinOutsideZone(address);
      if (outside) return outside;
      const zone = activeZone(address.zone.slug);
      const open = openOrderCount(key);
      if (open >= maxOpenOrders) {
        const t = totals(sid, zone);
        return problem(409, "too_many_open_orders", "Too many open orders", {
          totals: zone ? t : { ...t, delivery_fee_kes: null, total_kes: null },
          limit: maxOpenOrders,
          open_orders: open,
        });
      }
      if (!zone) {
        const t = totals(sid, undefined);
        return problem(409, "zone_unavailable", "Zone unavailable", { totals: { ...t, delivery_fee_kes: null, total_kes: null } });
      }
      const t = totals(sid, zone);
      const settings = deps.settings();
      const allowed = request.payment_timing === "pay_now" ? settings.allow_pay_now : settings.allow_pay_on_delivery;
      if (!allowed) return problem(409, "payment_timing_unavailable", "Payment option unavailable", { totals: t });
      const missing = stockProblems(sid);
      if (missing.length > 0) return problem(409, "out_of_stock", "Out of stock", { totals: t, lines: missing });
      let slot: S["DeliverySlot"] | undefined;
      if (zone.mode === "slots") {
        slot = slotsFor(zone).find((s) => s.id === request.slot!.toLowerCase())!;
        const pastCutoff = new Date(slot.cutoff_at) <= now();
        if (pastCutoff) return problem(409, "slot_unavailable", "Slot unavailable", { totals: t });
        if (fullSlots.has(slot.id)) return problem(409, "slot_full", "Slot full", { totals: t });
      }
      if (request.expected_total_kes !== t.total_kes) return problem(409, "price_changed", "Prices changed", { totals: t });

      const placedAt = now();
      const lines = deps.lines(sid);
      const order: S["Order"] = {
        reference: newReference(),
        status: request.payment_timing === "pay_now" ? "awaiting_payment" : "confirmed",
        payment_timing: request.payment_timing,
        reserved_until: request.payment_timing === "pay_now" ? nairobiIso(new Date(placedAt.getTime() + settings.payment_hold_minutes * 60_000)) : null,
        placed_at: nairobiIso(placedAt),
        address: { label: address.label, address_text: address.address_text, landmark: address.landmark, latitude: address.latitude, longitude: address.longitude },
        delivery: {
          zone: zoneRef(zone),
          mode: zone.mode,
          slot: slot ? { date: slot.date, starts_at: slot.starts_at, ends_at: slot.ends_at } : null,
          eta_min_minutes: zone.mode === "fast" ? zone.eta_min_minutes : null,
          eta_max_minutes: zone.mode === "fast" ? zone.eta_max_minutes : null,
        },
        lines: lines.map((line) => {
          const unit = deps.priceOf(line.kind, line.slug);
          return { kind: line.kind, slug: line.slug, ...deps.names(line.kind, line.slug), unit_price_kes: unit, quantity: line.quantity, line_total_kes: unit * line.quantity, parts: deps.parts(line.kind, line.slug) };
        }),
        totals: t,
        history: [{ status: request.payment_timing === "pay_now" ? "awaiting_payment" : "confirmed", changed_at: nairobiIso(placedAt) }],
        // Contract v0.5.0 payment fields, as the backend sends them before Phase 7 B1.
        payment_status: null,
        payments: [],
        payment_attempts_left: request.payment_timing === "pay_now" ? 3 : null,
        payment_instructions: null,
      };
      deps.reserve(lines);
      deps.clearBasket(sid);
      orders.set(order.reference, { owner: key, order });
      state.keys.set(idempotencyKey.trim().toLowerCase(), { hash, reference: order.reference });
      return { status: 201, body: present(order), headers: NO_STORE };
    },

    listOrders(sid: string, page: number, pageSize: number): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const mine = [...orders.values()].filter((o) => o.owner === key).reverse();
      const start = (page - 1) * pageSize;
      if (page > 1 && start >= mine.length) return problem(404, "not_found", "Invalid page.");
      const results: S["OrderSummary"][] = mine.slice(start, start + pageSize).map(({ order }) => ({
        reference: order.reference,
        status: order.status,
        payment_timing: order.payment_timing,
        reserved_until: order.reserved_until,
        placed_at: order.placed_at,
        item_count: order.lines.reduce((n, l) => n + l.quantity, 0),
        total_kes: order.totals.total_kes,
        payment_status: order.payment_status,
      }));
      const pageUrl = (n: number) => `http://testserver/api/v1/orders?page=${n}&page_size=${pageSize}`;
      return {
        status: 200,
        body: { count: mine.length, next: start + pageSize < mine.length ? pageUrl(page + 1) : null, previous: page > 1 ? pageUrl(page - 1) : null, results },
        headers: NO_STORE,
      };
    },

    getOrder(sid: string, reference: string): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      const found = orders.get(reference.trim().toUpperCase());
      if (!found || found.owner !== key) return problem(404, "not_found", "Not found.");
      return { status: 200, body: present(found.order), headers: NO_STORE };
    },

    /**
     * P-1, contract v0.5.0 ("Phase 7: contract v0.5.0"). Check order: 401 → (403 in
     * the handler) → 429 → 400 key → 422 body → 404 → overdue hold expired → existing
     * key: 200 / 422 reused → the 409s in their order → recorded (201).
     */
    submitPayment(sid: string, reference: string, idempotencyKey: string | null, body: unknown): MockResponse {
      const key = signedIn(sid);
      if (typeof key !== "string") return key;
      if (!paymentsBuilt) return problem(501, "not_implemented", "Not implemented yet");
      const state = customerState(key);
      const hourAgo = now().getTime() - 3600_000;
      state.paymentRequests = state.paymentRequests.filter((t) => t > hourAgo);
      if (state.paymentRequests.length >= 10) return { ...problem(429, "rate_limited", "Too many requests"), headers: { "Content-Type": "application/problem+json", "Retry-After": "600" } };
      state.paymentRequests.push(now().getTime());
      if (!idempotencyKey || !UUID.test(idempotencyKey.trim())) return problem(400, "idempotency_key_invalid", "Idempotency-Key missing or invalid");
      const raw = record(body)?.mpesa_code;
      if (typeof raw !== "string" || raw.length < 1 || raw.length > 40) return fieldError("mpesa_code", "Enter the M-Pesa code.");
      const code = raw.replace(/\s+/g, "").toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(code)) return fieldError("mpesa_code", "Enter the 10 letters and digits of the M-Pesa code.");
      const found = orders.get(reference.trim().toUpperCase());
      if (!found || found.owner !== key) return problem(404, "not_found", "Not found.");
      const { order } = found;
      expireIfOverdue(order);
      const lowerKey = idempotencyKey.trim().toLowerCase();
      const seen = state.paymentKeys.get(lowerKey);
      if (seen) {
        if (seen.reference !== order.reference || seen.code !== code) return problem(422, "idempotency_key_reused", "Idempotency-Key already used for another request");
        return { status: 200, body: present(order), headers: NO_STORE };
      }
      const ended = order.status === "expired" || order.status === "cancelled";
      if (order.payment_timing === "pay_on_delivery") return problem(409, "payment_not_expected", "This order is paid on delivery");
      if (order.payments.some((p) => p.status === "paid" || p.status === "refund_due" || p.status === "refunded")) return problem(409, "order_already_paid", "This order is already paid");
      const pending = ended ? order.payments.some((p) => p.status === "late") : order.payments.some((p) => p.status === "awaiting_verification");
      if (pending) return problem(409, "payment_pending", "A code for this order is being checked");
      if (ended && (lateCounts.get(order.reference) ?? 0) >= 3) return problem(409, "payment_attempts_exhausted", "No more codes for this order");
      if (usedCodes.has(code)) return problem(409, "mpesa_code_used", "This code was already used");
      const late = ended || order.status !== "awaiting_payment";
      order.payments.unshift({ mpesa_code: code, status: late ? "late" : "awaiting_verification", submitted_at: nairobiIso(now()), decided_at: null });
      usedCodes.add(code);
      if (late) lateCounts.set(order.reference, (lateCounts.get(order.reference) ?? 0) + 1);
      else moveTo(order, "awaiting_verification"); // the hold stops expiring while staff check (P7-4)
      refreshPaymentStatus(order);
      state.paymentKeys.set(lowerKey, { reference: order.reference, code });
      return { status: 201, body: present(order), headers: NO_STORE };
    },
  };
}

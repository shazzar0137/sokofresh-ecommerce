/**
 * In-memory stand-in for the backend's basket and sign-in (Phase 5), shared by
 * the MSW handlers (Vitest, `npm run dev` with mocking) and the Playwright stub
 * backend (tests/e2e/support). Never used in production builds.
 *
 * It follows the documented rules (CONTRACTS.md F-21 to F-33 and "Sign-in
 * flow"), simplified where the backend's detail does not change what the
 * storefront shows:
 * - stock per product comes from the catalogue fixture's stock status
 *   (in stock 20, "low" its quantity_left or 5, sold out 0) and is shared by a
 *   product's own line and the kits containing it;
 * - basket bodies are typed with the generated contract (`satisfies`), and
 *   the contract test validates them at runtime against openapi.yaml;
 * - allauth answers use the shapes recorded from the real backend.
 *
 * Plain TypeScript with type-only imports, so Node can load it directly
 * (type stripping). All values are invented test data.
 */
import type { components } from "../../api/schema";
import type { CheckoutDeps, CheckoutLine } from "./checkout";

type S = components["schemas"];

/** The catalogue the store sells from (catalogue.ts in tests; passed in so this file has no runtime imports). */
export interface MockCatalogue {
  products: readonly S["ProductSummary"][];
  mealKits: readonly S["MealKit"][];
  deliveryZones: readonly S["DeliveryZone"][];
}

/** The store settings checkout reads (C-10); tests may switch the payment options off. */
export interface MockCheckoutSettings {
  allow_pay_now: boolean;
  allow_pay_on_delivery: boolean;
  payment_hold_minutes: number;
  free_delivery_threshold_kes: number | null;
}
type Basket = S["Basket"];
type BasketLine = S["BasketLine"];
type Problem = S["ProblemDetail"];

export interface MockResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

/** The correct SMS code in tests and mock mode. */
export const MOCK_SMS_CODE = "123456";
/** Numbers that trigger documented failures (invented, never real customers). */
export const MOCK_NUMBERS = {
  rateLimited: "+254711000429",
  smsUnavailable: "+254711000503",
} as const;
/** A Turnstile token the mock treats as failed (Cloudflare's "always fails" test behaviour). */
export const MOCK_FAILING_TURNSTILE_TOKEN = "fail";

const MAX_QUANTITY = 99;
/** Low-stock level used by the mock for D-079 (the backend uses each product's own or the store setting). */
export const MOCK_LOW_STOCK = 10;
const MAX_LINES = 50;

interface LineState {
  id: string;
  kind: "product" | "meal_kit";
  slug: string;
  quantity: number;
  seenPrice: number;
}

interface BasketState {
  lines: LineState[];
  zone: string | null;
  updatedAt: string | null;
  mergedNote: S["BasketWarning"] | null;
}

interface SessionState {
  basket: BasketState;
  user: { id: number; phone: string } | null;
  pending: { phone: string; attempts: number } | null;
}

function emptyBasket(): BasketState {
  return { lines: [], zone: null, updatedAt: null, mergedNote: null };
}

function problem(status: number, code: Problem["code"], title: string, extra: Partial<Problem> = {}): MockResponse {
  const body: Problem = { type: "about:blank", title, status, detail: `${title}.`, code, errors: [], ...extra };
  return { status, body, headers: { "Content-Type": "application/problem+json" } };
}

function allauthError(status: number, code: string, message: string, param?: string, headers?: Record<string, string>): MockResponse {
  return { status, body: { status, errors: [{ message, code, ...(param ? { param } : {}) }] }, headers };
}

const FLOWS_SIGNED_OUT = [{ id: "login" }, { id: "login_by_code" }];

function maskPhone(phone: string): string {
  return `${phone.slice(0, 5)}*****${phone.slice(-3)}`;
}

let lineCounter = 0;
function newLineId(): string {
  lineCounter += 1;
  return `00000000-0000-4000-8000-${String(lineCounter).padStart(12, "0")}`;
}

/** Creates an independent store (one per test, or one per stub-backend run). */
export function createMockStore({ products, mealKits, deliveryZones }: MockCatalogue) {
  const sessions = new Map<string, SessionState>();
  /** Saved baskets of signed-in customers, by phone. */
  const accounts = new Map<string, { id: number; basket: BasketState }>();
  /** Test hooks: current prices and stock can be changed to see warnings. */
  const priceOverride = new Map<string, number>();
  const stockOverride = new Map<string, number>();

  function session(sid: string): SessionState {
    let state = sessions.get(sid);
    if (!state) {
      state = { basket: emptyBasket(), user: null, pending: null };
      sessions.set(sid, state);
    }
    return state;
  }

  function productRecord(slug: string) {
    return products.find((p) => p.slug === slug);
  }
  function kitRecord(slug: string) {
    return mealKits.find((k) => k.slug === slug);
  }

  /** A product that is only in a kit's item list (not in the product fixture). */
  function kitOnlyItem(slug: string) {
    for (const kit of mealKits) {
      const item = kit.items.find((i) => i.product.slug === slug);
      if (item) return item;
    }
    return undefined;
  }

  function productOnSale(slug: string): boolean {
    const p = productRecord(slug);
    if (p) return p.price_kes > 0;
    const item = kitOnlyItem(slug);
    return Boolean(item && item.is_available && item.product.price_kes > 0);
  }

  function stockOf(slug: string): number {
    if (stockOverride.has(slug)) return stockOverride.get(slug) as number;
    const p = productRecord(slug);
    if (!p) return productOnSale(slug) ? 20 : 0;
    if (p.price_kes <= 0) return 0;
    if (p.stock.status === "out_of_stock") return 0;
    if (p.stock.status === "low") return p.stock.quantity_left ?? 5;
    return 20;
  }

  /**
   * D-079 (contract v0.3.3), as the backend: an exact number only when every
   * product involved is sold out or at/below the low-stock level.
   */
  function mayShowExact(kind: "product" | "meal_kit", slug: string): boolean {
    return [...usage(kind, slug, 1).keys()].every((product) => {
      const stock = stockOf(product);
      return stock === 0 || stock <= MOCK_LOW_STOCK;
    });
  }

  function priceOf(kind: "product" | "meal_kit", slug: string): number {
    if (priceOverride.has(slug)) return priceOverride.get(slug) as number;
    return kind === "product" ? (productRecord(slug)?.price_kes ?? 0) : (kitRecord(slug)?.price_kes ?? 0);
  }

  /** Units of each product a line uses. */
  function usage(kind: "product" | "meal_kit", slug: string, quantity: number): Map<string, number> {
    const used = new Map<string, number>();
    if (kind === "product") used.set(slug, quantity);
    else for (const item of kitRecord(slug)?.items ?? []) used.set(item.product.slug, item.quantity * quantity);
    return used;
  }

  /**
   * The most of this item the basket could hold, given the other lines (F-26).
   * `earlierOnly`: count only lines before this one, as the backend does when it
   * serves stock to lines in basket order (contract note 2026-12-05).
   */
  function maxFor(basket: BasketState, kind: "product" | "meal_kit", slug: string, exceptLineId?: string, earlierOnly = false): number {
    const perUnit = usage(kind, slug, 1);
    let max = MAX_QUANTITY;
    const own = basket.lines.findIndex((l) => l.id === exceptLineId);
    const others = earlierOnly && own >= 0 ? basket.lines.slice(0, own) : basket.lines;
    for (const [product, unitsPerItem] of perUnit) {
      let usedElsewhere = 0;
      for (const line of others) {
        if (line.id === exceptLineId) continue;
        usedElsewhere += usage(line.kind, line.slug, line.quantity).get(product) ?? 0;
      }
      max = Math.min(max, Math.floor(Math.max(0, stockOf(product) - usedElsewhere) / unitsPerItem));
    }
    return max;
  }

  function itemAvailable(kind: "product" | "meal_kit", slug: string): boolean {
    if (kind === "product") return productOnSale(slug);
    const kit = kitRecord(slug);
    return Boolean(kit && kit.price_kes > 0 && kit.items.every((i) => productOnSale(i.product.slug)));
  }

  function productBody(slug: string): S["BasketProduct"] {
    const p = productRecord(slug);
    const kitItem = p ? undefined : kitOnlyItem(slug)?.product;
    return {
      slug,
      name_en: p?.name_en ?? kitItem?.name_en ?? slug,
      name_sw: p?.name_sw ?? kitItem?.name_sw ?? null,
      unit_label: p?.unit_label ?? kitItem?.unit_label ?? "",
      image: p?.image ?? null,
      tile_tone: p?.tile_tone ?? null,
      is_demo: p?.is_demo ?? false,
    } satisfies S["BasketProduct"];
  }

  function render(basket: BasketState): Basket {
    const lines: BasketLine[] = basket.lines.map((line) => {
      const available = itemAvailable(line.kind, line.slug);
      const price = priceOf(line.kind, line.slug);
      const max = maxFor(basket, line.kind, line.slug, line.id, true);
      const shopHasNone = [...usage(line.kind, line.slug, 1).keys()].some((product) => stockOf(product) === 0);
      const warnings: S["LineWarning"][] = [];
      let counted = line.quantity;
      if (!available || shopHasNone) {
        counted = 0;
        warnings.push({ code: "unavailable", reason: available ? "out_of_stock" : "not_sold", available_quantity: null, previous_price_kes: null, price_kes: null });
      } else if (line.quantity > max) {
        counted = max;
        warnings.push({ code: "limited_stock", reason: null, available_quantity: mayShowExact(line.kind, line.slug) ? max : null, previous_price_kes: null, price_kes: null });
      }
      if (available && !shopHasNone && price !== line.seenPrice) {
        warnings.push({ code: "price_changed", reason: null, available_quantity: null, previous_price_kes: line.seenPrice, price_kes: price });
      }
      const kit = line.kind === "meal_kit" ? kitRecord(line.slug) : undefined;
      const kitSaving = kit?.saving_kes ?? 0;
      return {
        id: line.id,
        kind: line.kind,
        product: line.kind === "product" ? productBody(line.slug) : null,
        meal_kit: kit
          ? {
              slug: kit.slug,
              name_en: kit.name_en,
              name_sw: kit.name_sw,
              image: kit.image,
              tile_tone: null,
              items: kit.items.map((i) => ({ product: productBody(i.product.slug), quantity: i.quantity })),
              is_demo: kit.is_demo,
            }
          : null,
        quantity: line.quantity,
        unit_price_kes: price,
        counted_quantity: counted,
        line_total_kes: price * counted,
        kit_saving_kes: kitSaving * counted,
        is_available: available && !shopHasNone,
        warnings,
      } satisfies BasketLine;
    });
    const subtotal = lines.reduce((sum, l) => sum + l.line_total_kes, 0);
    const zone = deliveryZones.find((z) => z.slug === basket.zone) ?? null;
    let delivery: S["BasketDelivery"] | null = null;
    if (zone) {
      const threshold = zone.free_delivery_threshold_kes;
      const isFree = threshold !== null && subtotal >= threshold;
      delivery = {
        fee_kes: isFree ? 0 : zone.fee_kes,
        standard_fee_kes: zone.fee_kes,
        free_delivery_threshold_kes: threshold,
        amount_to_free_delivery_kes: threshold === null ? null : Math.max(0, threshold - subtotal),
        is_free: isFree,
      };
    }
    const warnings: S["BasketWarning"][] = [];
    if (basket.mergedNote) warnings.push(basket.mergedNote);
    if (basket.zone && !zone) {
      warnings.push({ code: "zone_unavailable", zone: basket.zone, lines_added: null, lines_combined: null, quantity_capped: null, lines_not_merged: null, items_not_merged: null });
    }
    return {
      lines,
      item_count: basket.lines.reduce((n, l) => n + l.quantity, 0),
      subtotal_kes: subtotal,
      kit_savings_kes: lines.reduce((n, l) => n + l.kit_saving_kes, 0),
      zone: zone ? { slug: zone.slug, name: zone.name } : null,
      delivery,
      total_kes: delivery ? subtotal + delivery.fee_kes : null,
      warnings,
      updated_at: basket.updatedAt,
    } satisfies Basket;
  }

  function ok(basket: BasketState): MockResponse {
    const response = { status: 200, body: render(basket), headers: { "Cache-Control": "private, no-store" } };
    basket.mergedNote = null; // the backend sends it once, on the next basket answer of any kind
    return response;
  }

  function touch(basket: BasketState) {
    basket.updatedAt = new Date().toISOString();
  }

  function setQuantity(basket: BasketState, kind: "product" | "meal_kit", slug: string, quantity: number, existing?: LineState): MockResponse | null {
    if (quantity > MAX_QUANTITY) return problem(409, "quantity_limit", "Quantity limit", { max_quantity: MAX_QUANTITY });
    const max = maxFor(basket, kind, slug, existing?.id);
    if (quantity > max) {
      return mayShowExact(kind, slug) ? problem(409, "insufficient_stock", "Not enough stock", { max_quantity: max }) : problem(409, "insufficient_stock", "Not enough stock");
    }
    return null;
  }

  function sessionResponse(sid: string): MockResponse {
    const user = session(sid).user;
    if (!user) return { status: 401, body: { status: 401, data: { flows: FLOWS_SIGNED_OUT }, meta: { is_authenticated: false } } };
    return {
      status: 200,
      body: { status: 200, data: { user: { id: user.id, display: maskPhone(user.phone), has_usable_password: false }, methods: [{ method: "code", at: 0 }] }, meta: { is_authenticated: true } },
    };
  }

  /**
   * What the checkout mock (checkout.ts) needs from the basket: passed in by
   * the caller, so this file keeps no runtime imports (Node loads it as is).
   */
  function checkoutDeps(settings: MockCheckoutSettings, { reserveStock = true }: { reserveStock?: boolean } = {}): CheckoutDeps {
    const basketOf = (sid: string) => session(sid).basket;
    const supplyMax = (sid: string, line: CheckoutLine) => {
      const basket = basketOf(sid);
      const shopHasNone = [...usage(line.kind, line.slug, 1).keys()].some((product) => stockOf(product) === 0);
      if (!itemAvailable(line.kind, line.slug) || shopHasNone) return 0;
      return maxFor(basket, line.kind, line.slug, line.id, true);
    };
    return {
      customer: (sid) => session(sid).user?.phone ?? null,
      lines: (sid) => basketOf(sid).lines.map(({ id, kind, slug, quantity }) => ({ id, kind, slug, quantity })),
      clearBasket(sid) {
        const basket = basketOf(sid);
        basket.lines = [];
        touch(basket);
      },
      zones: () => deliveryZones,
      settings: () => settings,
      priceOf,
      kitSaving: (slug) => kitRecord(slug)?.saving_kes ?? 0,
      canSupply: (sid, line) => line.quantity <= supplyMax(sid, line),
      // A line no longer on sale gets an exact 0 (v0.4.1); otherwise exact only where D-079 allows.
      availableFor: (sid, line) => (!itemAvailable(line.kind, line.slug) ? 0 : mayShowExact(line.kind, line.slug) ? supplyMax(sid, line) : null),
      names(kind, slug) {
        const named = kind === "product" ? productBody(slug) : kitRecord(slug);
        return { name_en: named?.name_en ?? slug, name_sw: named?.name_sw || null };
      },
      parts: (kind, slug) =>
        kind === "meal_kit"
          ? (kitRecord(slug)?.items ?? []).map((i) => ({ slug: i.product.slug, name_en: productBody(i.product.slug).name_en, name_sw: productBody(i.product.slug).name_sw, quantity: i.quantity }))
          : [],
      reserve(lines) {
        if (!reserveStock) return;
        for (const line of lines) {
          for (const [product, units] of usage(line.kind, line.slug, line.quantity)) stockOverride.set(product, stockOf(product) - units);
        }
      },
    };
  }

  return {
    checkoutDeps,
    /** Test hooks. */
    setPrice(slug: string, price: number) {
      priceOverride.set(slug, price);
    },
    setStock(slug: string, quantity: number) {
      stockOverride.set(slug, quantity);
    },
    isSignedIn(sid: string): boolean {
      return session(sid).user !== null;
    },
    /** Django gives the visitor a new session key at sign-in and sign-out; the state moves with it. */
    moveSession(fromSid: string, toSid: string) {
      const state = sessions.get(fromSid);
      if (!state) return;
      sessions.set(toSid, state);
      sessions.delete(fromSid);
    },

    getBasket(sid: string): MockResponse {
      return ok(session(sid).basket);
    },

    addLine(sid: string, body: unknown): MockResponse {
      const basket = session(sid).basket;
      const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
      const kind = typeof input.product === "string" ? "product" : typeof input.meal_kit === "string" ? "meal_kit" : null;
      const slug = (kind === "product" ? input.product : input.meal_kit) as string;
      const quantity = input.quantity === undefined ? 1 : input.quantity;
      if (!kind || (typeof input.product === "string" && typeof input.meal_kit === "string")) {
        return problem(422, "validation_error", "Validation failed", { errors: [{ field: null, code: "invalid", message: "Give a product or a meal kit." }] });
      }
      if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
        return problem(422, "validation_error", "Validation failed", { errors: [{ field: "quantity", code: "max_value", message: "Ensure this value is less than or equal to 99." }] });
      }
      const exists = kind === "product" ? productRecord(slug) : kitRecord(slug);
      if (!exists || !itemAvailable(kind, slug)) return problem(409, "item_unavailable", "Item not on sale");
      const line = basket.lines.find((l) => l.kind === kind && l.slug === slug);
      // Stock is checked before the line limit, as the backend does (review QA-13).
      const refusal = setQuantity(basket, kind, slug, (line?.quantity ?? 0) + quantity, line);
      if (refusal) return refusal;
      if (!line && basket.lines.length >= MAX_LINES) return problem(409, "basket_full", "Basket full");
      if (line) line.quantity += quantity;
      else basket.lines.push({ id: newLineId(), kind, slug, quantity, seenPrice: priceOf(kind, slug) });
      touch(basket);
      return ok(basket);
    },

    updateLine(sid: string, lineId: string, body: unknown): MockResponse {
      const basket = session(sid).basket;
      const line = basket.lines.find((l) => l.id === lineId);
      if (!line) return problem(404, "not_found", "Not found");
      const quantity = (typeof body === "object" && body !== null ? (body as Record<string, unknown>).quantity : undefined) as unknown;
      if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
        return problem(422, "validation_error", "Validation failed", { errors: [{ field: "quantity", code: "invalid", message: "Enter 1 to 99." }] });
      }
      if (quantity > line.quantity) {
        if (!itemAvailable(line.kind, line.slug)) return problem(409, "item_unavailable", "Item not on sale");
        const refusal = setQuantity(basket, line.kind, line.slug, quantity, line);
        if (refusal) return refusal;
      }
      line.quantity = quantity; // the price warning stays until POST /basket/review (F-32, corrected 2026-12-05)
      touch(basket);
      return ok(basket);
    },

    removeLine(sid: string, lineId: string): MockResponse {
      const basket = session(sid).basket;
      const index = basket.lines.findIndex((l) => l.id === lineId);
      if (index < 0) return problem(404, "not_found", "Not found");
      basket.lines.splice(index, 1);
      touch(basket);
      return ok(basket);
    },

    setZone(sid: string, body: unknown): MockResponse {
      const basket = session(sid).basket;
      const zone = typeof body === "object" && body !== null ? (body as Record<string, unknown>).zone : undefined;
      if (zone !== null && (typeof zone !== "string" || !deliveryZones.some((z) => z.slug === zone))) {
        return problem(422, "validation_error", "Validation failed", { errors: [{ field: "zone", code: "invalid", message: "Choose an area we deliver to." }] });
      }
      basket.zone = zone;
      touch(basket);
      return ok(basket);
    },

    review(sid: string): MockResponse {
      const basket = session(sid).basket;
      for (const line of basket.lines) line.seenPrice = priceOf(line.kind, line.slug);
      touch(basket);
      return ok(basket);
    },

    // ----- allauth (sign-in) -----

    session: sessionResponse,

    requestCode(sid: string, body: unknown, turnstileToken: string | null): MockResponse {
      if (!turnstileToken || turnstileToken === MOCK_FAILING_TURNSTILE_TOKEN) {
        return allauthError(400, "turnstile_failed", "Please confirm you are not a robot and try again.");
      }
      const phone = typeof body === "object" && body !== null ? (body as Record<string, unknown>).phone : undefined;
      if (typeof phone !== "string" || !/^\+254(7\d{8}|1\d{8})$/.test(phone)) {
        return allauthError(400, "invalid_phone", "Enter a valid Kenyan mobile number.", "phone");
      }
      if (phone === MOCK_NUMBERS.rateLimited) {
        return allauthError(429, "too_many_requests", "Too many codes for this number. Try again later.", undefined, { "Retry-After": "540" });
      }
      if (phone === MOCK_NUMBERS.smsUnavailable) {
        return allauthError(503, "sms_unavailable", "We can't send codes right now. Please try again later.");
      }
      session(sid).pending = { phone, attempts: 0 };
      return { status: 401, body: { status: 401, data: { flows: [{ id: "login" }, { id: "login_by_code", is_pending: true }] }, meta: { is_authenticated: false } } };
    },

    confirmCode(sid: string, body: unknown): MockResponse {
      const state = session(sid);
      if (!state.pending) return { status: 409, body: { status: 409 } };
      const code = typeof body === "object" && body !== null ? (body as Record<string, unknown>).code : undefined;
      if (code !== MOCK_SMS_CODE) {
        state.pending.attempts += 1;
        if (state.pending.attempts >= 3) state.pending = null;
        return allauthError(400, "incorrect_code", "Incorrect code.", "code");
      }
      const phone = state.pending.phone;
      state.pending = null;
      let account = accounts.get(phone);
      if (!account) {
        account = { id: accounts.size + 1, basket: emptyBasket() };
        accounts.set(phone, account);
      }
      // Combine the guest basket into the saved one, following the backend's
      // merge_guest_basket (D-064, F-30; review ARC-9).
      const guest = state.basket;
      const saved = account.basket;
      let added = 0;
      let combined = 0;
      let capped = 0;
      let notMerged = 0;
      const notMergedItems: S["NotMergedItem"][] = [];
      // The same rule as the backend's merge_guest_basket (Stage B R-1, SB-1;
      // integration review §16 X-2), line for line:
      //   sold out in the shop → shared line keeps the larger quantity; a
      //     guest-only line moves at its own quantity (shown unavailable);
      //   in stock but the account's other lines use all of it → shared line
      //     keeps the account's quantity; a guest-only line is not moved and is
      //     listed in items_not_merged;
      //   otherwise min(total, 99, what is left); guest-only capped at what is left.
      const noLines: BasketState = { ...saved, lines: [] };
      for (const line of guest.lines) {
        const same = saved.lines.find((l) => l.kind === line.kind && l.slug === line.slug);
        const shopHasNone = maxFor(noLines, line.kind, line.slug) === 0;
        if (same) {
          const total = same.quantity + line.quantity;
          const limit = maxFor(saved, line.kind, line.slug, same.id);
          let quantity: number;
          if (shopHasNone) quantity = Math.max(same.quantity, line.quantity);
          else if (limit === 0) quantity = same.quantity;
          else quantity = Math.min(total, MAX_QUANTITY, limit);
          if (quantity < total) capped += 1;
          same.quantity = quantity;
          combined += 1;
        } else if (saved.lines.length < MAX_LINES && !(maxFor(saved, line.kind, line.slug) === 0 && !shopHasNone)) {
          const limit = maxFor(saved, line.kind, line.slug);
          let quantity = line.quantity;
          if (limit >= 1 && limit < quantity) {
            quantity = limit;
            capped += 1;
          }
          saved.lines.push({ ...line, id: newLineId(), quantity }); // a sold-out item moves across too
          added += 1;
        } else {
          // Basket full (50 lines), or no stock left for it after the account's other lines.
          notMerged += 1;
          const named = line.kind === "product" ? productBody(line.slug) : kitRecord(line.slug);
          notMergedItems.push({ kind: line.kind, slug: line.slug, name_en: named?.name_en ?? line.slug, name_sw: named?.name_sw || null, quantity: line.quantity }); // backend: `name_sw or None`; O-14 quantity
        }
      }
      const guestIsNewer = !saved.updatedAt || (guest.updatedAt ?? "") >= saved.updatedAt;
      const [newest, other] = guestIsNewer ? [guest, saved] : [saved, guest];
      saved.zone = newest.zone ?? other.zone;
      if (added + combined + capped + notMerged > 0) {
        saved.mergedNote = {
          code: "basket_merged",
          zone: null,
          lines_added: added,
          lines_combined: combined,
          quantity_capped: capped,
          lines_not_merged: notMerged,
          items_not_merged: notMergedItems,
        };
      }
      if (guest.lines.length > 0 || guest.zone) touch(saved);
      state.basket = saved;
      state.user = { id: account.id, phone };
      return sessionResponse(sid);
    },

    signOut(sid: string): MockResponse {
      const state = session(sid);
      state.user = null;
      state.basket = emptyBasket(); // the saved basket stays with the account
      return { status: 401, body: { status: 401, data: { flows: FLOWS_SIGNED_OUT }, meta: { is_authenticated: false } } };
    },
  };
}

export type MockStore = ReturnType<typeof createMockStore>;

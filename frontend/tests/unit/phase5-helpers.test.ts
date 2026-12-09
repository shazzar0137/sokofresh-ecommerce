import { describe, expect, it } from "vitest";

import { apiErrorFromResponse } from "@/api/errors";
import { basketErrorMessage, itemCount } from "@/features/cart/basket-messages";
import { increaseBlockedReason } from "@/features/cart/line-limits";
import type { BasketLine } from "@/features/cart/basket-query";
import {
  __deliveryAreaStorageKey,
  adoptDeliveryArea,
  isAreaChoicePending,
  markAreaChoiceSynced,
} from "@/features/delivery/delivery-area-store";
import { mergeSummary } from "@/features/cart/merge-notice";
import { formatKESOrDash } from "@/utils/money";
import { formatKenyanMobileLocal } from "@/utils/phone";

function problem(status: number, body: object) {
  return apiErrorFromResponse(new Response(null, { status }), { type: "about:blank", title: "t", status, detail: "d", errors: [], ...body });
}

describe("ApiError.maxQuantity (F-26)", () => {
  it("keeps a whole number 0–99 from the API", () => {
    expect(problem(409, { code: "insufficient_stock", max_quantity: 3 }).maxQuantity).toBe(3);
    expect(problem(409, { code: "insufficient_stock", max_quantity: 0 }).maxQuantity).toBe(0);
  });
  it.each([-1, 100, 2.5, "3", null])("ignores an untrustworthy value %j", (value) => {
    expect(problem(409, { code: "insufficient_stock", max_quantity: value }).maxQuantity).toBeUndefined();
  });
});

describe("basket messages", () => {
  it.each([
    [{ code: "insufficient_stock", max_quantity: 0 }, "Sold out right now: Tomatoes 1kg. Nothing was added."],
    [{ code: "insufficient_stock", max_quantity: 4 }, "Only 4 can be in your basket right now: Tomatoes 1kg. Your basket was not changed."],
    [{ code: "insufficient_stock" }, "Not enough in stock: Tomatoes 1kg. Your basket was not changed."],
    [{ code: "quantity_limit", max_quantity: 99 }, "Up to 99 of each item: Tomatoes 1kg. Your basket was not changed."],
    [{ code: "item_unavailable" }, "Not on sale right now: Tomatoes 1kg. Nothing was added."],
    [{ code: "basket_full" }, "Your basket is full (50 different items). Remove one to add another. Your basket was not changed."],
    [{ code: "rate_limited" }, "Too many changes at once. Please wait a moment and try again."],
  ])("%j", (body, expected) => {
    expect(basketErrorMessage(problem(409, body), "Tomatoes 1kg")).toBe(expected);
  });
  it("counts items in words", () => {
    expect(itemCount(1)).toBe("1 item");
    expect(itemCount(0)).toBe("0 items");
  });
});

describe("increaseBlockedReason", () => {
  const line = (over: Partial<BasketLine>): BasketLine => ({
    id: "1",
    kind: "product",
    product: null,
    meal_kit: null,
    quantity: 1,
    unit_price_kes: 10,
    counted_quantity: 1,
    line_total_kes: 10,
    kit_saving_kes: 0,
    is_available: true,
    warnings: [],
    ...over,
  });
  const warning = (code: "unavailable" | "limited_stock", extra: object = {}) => ({ code, reason: null, available_quantity: null, previous_price_kes: null, price_kes: null, ...extra });

  it("allows + normally", () => expect(increaseBlockedReason(line({}))).toBeNull());
  it("blocks at 99", () => expect(increaseBlockedReason(line({ quantity: 99 }))).toBe("Up to 99 per item"));
  it("blocks at the available stock the API reported", () => {
    expect(increaseBlockedReason(line({ quantity: 3, warnings: [warning("limited_stock", { available_quantity: 3 })] }))).toBe("Only 3 available");
    expect(increaseBlockedReason(line({ quantity: 2, warnings: [warning("limited_stock", { available_quantity: 3 })] }))).toBeNull();
  });
  it("0 available on an available line: stock used by earlier lines (contract v0.3.2)", () => {
    expect(increaseBlockedReason(line({ quantity: 1, warnings: [warning("limited_stock", { available_quantity: 0 })] }))).toBe("No more available");
  });
  it("blocks unavailable lines with the reason", () => {
    expect(increaseBlockedReason(line({ is_available: false, warnings: [warning("unavailable", { reason: "not_sold" })] }))).toBe("No longer on sale");
    expect(increaseBlockedReason(line({ is_available: false, warnings: [warning("unavailable", { reason: "out_of_stock" })] }))).toBe("Sold out right now");
  });
});

describe("display helpers", () => {
  it("formatKESOrDash shows API amounts or a dash, never a wrong number", () => {
    expect(formatKESOrDash(1090)).toBe("KES\u00a01,090");
    expect(formatKESOrDash(0)).toBe("KES\u00a00");
    for (const bad of [-1, 1.5, "100", null, undefined, Number.NaN]) expect(formatKESOrDash(bad)).toBe("—");
  });
  it("formatKenyanMobileLocal", () => {
    expect(formatKenyanMobileLocal("+254712345678")).toBe("0712 345 678");
    expect(formatKenyanMobileLocal("+254112345678")).toBe("0112 345 678");
    expect(formatKenyanMobileLocal("nonsense")).toBe("nonsense");
  });
});

describe("delivery-area store (F-6)", () => {
  it("adopting the basket's zone is not a new choice and accepts only valid slugs", () => {
    adoptDeliveryArea("kilimani");
    expect(window.localStorage.getItem(__deliveryAreaStorageKey)).toBe("kilimani");
    expect(isAreaChoicePending()).toBe(false);
    adoptDeliveryArea("<script>");
    expect(window.localStorage.getItem(__deliveryAreaStorageKey)).toBe("kilimani");
    adoptDeliveryArea(null);
    expect(window.localStorage.getItem(__deliveryAreaStorageKey)).toBeNull();
    markAreaChoiceSynced();
    expect(isAreaChoicePending()).toBe(false);
  });
});

describe("mergeSummary (API-2)", () => {
  const w = (over: object) => ({ code: "basket_merged" as const, zone: null, lines_added: 0, lines_combined: 0, quantity_capped: 0, lines_not_merged: 0, items_not_merged: [], ...over });
  it("says nothing when nothing happened", () => expect(mergeSummary(w({}))).toBeNull());
  it("counts moved items", () => expect(mergeSummary(w({ lines_added: 2, lines_combined: 1 }))).toBe("We added 3 different items from before you signed in to your account's basket."));
  it("mentions lowered quantities, with the 99 limit", () => expect(mergeSummary(w({ lines_combined: 1, quantity_capped: 1 }))).toContain("Some quantities were lowered to what is available (and at most 99 of each item)."));
  it("names the items that did not fit", () =>
    expect(
      mergeSummary(
        w({
          lines_not_merged: 2,
          items_not_merged: [
            { kind: "product", slug: "sukuma-wiki", name_en: "Sukuma wiki bunch", name_sw: "Sukuma wiki" },
            { kind: "meal_kit", slug: "githeri-kit", name_en: "Githeri kit", name_sw: null },
          ],
        }),
      ),
    ).toBe("2 different items from before you signed in could not be added (not in stock, or the basket's limit of 50 different items): Sukuma wiki bunch, Githeri kit."));
});

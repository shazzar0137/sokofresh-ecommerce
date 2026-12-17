import { describe, expect, it } from "vitest";

import { ApiError, apiErrorFromResponse } from "@/api/errors";
import { outOfStockLines, pinCounty, problemTotals } from "@/features/checkout/checkout-problem";

function problem(extra: Record<string, unknown>, status = 409, code = "price_changed") {
  return apiErrorFromResponse(new Response(null, { status }), { type: "about:blank", title: "t", status, detail: "d", code, errors: [], ...extra });
}
const TOTALS = { subtotal_kes: 60, kit_savings_kes: 0, delivery_fee_kes: 150, total_kes: 210 };

describe("checkout problem fields (untrusted input)", () => {
  it("reads 409 totals, including null fee and total (zone_unavailable)", () => {
    expect(problemTotals(problem({ totals: TOTALS }))).toEqual(TOTALS);
    expect(problemTotals(problem({ totals: { ...TOTALS, delivery_fee_kes: null, total_kes: null } }))).toMatchObject({ total_kes: null });
  });

  it.each([
    ["missing", {}],
    ["negative", { totals: { ...TOTALS, total_kes: -1 } }],
    ["fraction", { totals: { ...TOTALS, subtotal_kes: 1.5 } }],
    ["string", { totals: { ...TOTALS, delivery_fee_kes: "150" } }],
    ["not an object", { totals: [1, 2] }],
  ])("malformed totals (%s) are treated as missing", (_name, extra) => {
    expect(problemTotals(problem(extra))).toBeNull();
  });

  it("keeps only well-formed out-of-stock lines", () => {
    const good = { line_id: "l1", kind: "product", slug: "sukuma-wiki", name_en: "Sukuma wiki", name_sw: null, requested_quantity: 2, available_quantity: null };
    const lines = outOfStockLines(
      problem({ lines: [good, { ...good, kind: "car" }, { ...good, name_en: "" }, { ...good, available_quantity: -3 }, "x", { ...good, available_quantity: 1, line_id: "l2" }] }, 409, "out_of_stock"),
    );
    expect(lines.map((l) => l.line_id)).toEqual(["l1", "l2"]);
    expect(outOfStockLines(new Error("x"))).toEqual([]);
  });

  it("reads pin_county: a county, null outside our counties, undefined when absent or unknown", () => {
    expect(pinCounty(problem({ pin_county: "kiambu" }, 422, "address_outside_zone"))).toBe("kiambu");
    expect(pinCounty(problem({ pin_county: null }, 422, "address_outside_zone"))).toBeNull();
    expect(pinCounty(problem({}, 422, "address_outside_zone"))).toBeUndefined();
    expect(pinCounty(problem({ pin_county: "mombasa" }, 422, "address_outside_zone"))).toBeUndefined();
    expect(pinCounty(new ApiError({ status: 0, code: "timeout", title: "t", detail: "d" }))).toBeUndefined();
  });
});

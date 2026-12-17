import { ApiError, isRecord } from "@/api/errors";
import type { components } from "@/api/schema";

/**
 * Reads the extra fields of checkout problem answers (409 `totals` and
 * `lines`, 422 `pin_county`). Problem bodies are untrusted input: each value
 * is checked, and anything malformed is treated as missing, never shown.
 */

type S = components["schemas"];
export type ProblemTotals = { subtotal_kes: number; kit_savings_kes: number; delivery_fee_kes: number | null; total_kes: number | null };
export type OutOfStockLine = S["OutOfStockLine"];
export type County = S["DeliveryCountyEnum"];

const COUNTIES: readonly string[] = ["nairobi", "kiambu", "kajiado", "machakos"];

function isKes(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function problemTotals(error: unknown): ProblemTotals | null {
  const totals = error instanceof ApiError ? error.problem?.totals : undefined;
  if (!isRecord(totals)) return null;
  const { subtotal_kes, kit_savings_kes, delivery_fee_kes, total_kes } = totals;
  if (!isKes(subtotal_kes) || !isKes(kit_savings_kes)) return null;
  if (!(delivery_fee_kes === null || isKes(delivery_fee_kes)) || !(total_kes === null || isKes(total_kes))) return null;
  return { subtotal_kes, kit_savings_kes, delivery_fee_kes, total_kes };
}

export function outOfStockLines(error: unknown): OutOfStockLine[] {
  const lines = error instanceof ApiError ? error.problem?.lines : undefined;
  if (!Array.isArray(lines)) return [];
  return lines.filter(
    (line): line is OutOfStockLine =>
      isRecord(line) &&
      typeof line.line_id === "string" &&
      (line.kind === "product" || line.kind === "meal_kit") &&
      typeof line.slug === "string" &&
      typeof line.name_en === "string" &&
      line.name_en.length > 0 &&
      Number.isSafeInteger(line.requested_quantity) &&
      (line.available_quantity === null || (Number.isSafeInteger(line.available_quantity) && (line.available_quantity as number) >= 0)),
  );
}

/** `address_outside_zone`: our county code for the pin, null outside our counties, undefined if absent. */
export function pinCounty(error: unknown): County | null | undefined {
  if (!(error instanceof ApiError) || !error.problem || !("pin_county" in error.problem)) return undefined;
  const value = error.problem.pin_county;
  if (value === null) return null;
  return typeof value === "string" && COUNTIES.includes(value) ? (value as County) : undefined;
}

export function problemCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

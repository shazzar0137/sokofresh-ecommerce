import type { ZoneModel } from "@/features/catalogue/mappers";
import { formatKES } from "@/utils/money";

/**
 * Wording for a delivery area, from the API's values only (A-8, A-12).
 * A fast area shows the backend's usual range, never a single promise like
 * "45 minutes": the exact time depends on the address, confirmed at checkout.
 * A slot area never shows minutes.
 */
export function deliveryEstimate(zone: ZoneModel): { headline: string; detail: string } {
  if (zone.mode === "fast") {
    return zone.eta
      ? {
          headline:
            zone.eta.min === zone.eta.max
              ? `Usually arrives about ${zone.eta.min} minutes after you order`
              : `Usually arrives ${zone.eta.min}–${zone.eta.max} minutes after you order`,
          detail: "We confirm the time for your address at checkout.",
        }
      : { headline: "Fast delivery, usually the same day", detail: "We confirm the time for your address at checkout." };
  }
  return { headline: "Delivered in time slots", detail: "Choose a delivery slot at checkout." };
}

export function deliveryFee(zone: ZoneModel): string | null {
  if (zone.fee === null) return null;
  if (zone.fee === 0) return "Free delivery";
  const fee = `Delivery ${formatKES(zone.fee)}`;
  return zone.freeDeliveryThreshold ? `${fee}, free from ${formatKES(zone.freeDeliveryThreshold)}` : fee;
}

/** Case- and accent-insensitive match on the name, the areas covered and the county. */
export function zoneMatches(zone: ZoneModel, countyLabel: string, query: string): boolean {
  const normalise = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
  const q = normalise(query.trim());
  if (!q) return true;
  return [zone.name, zone.coverage ?? "", countyLabel].some((field) => normalise(field).includes(q));
}

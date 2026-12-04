import { formatKES } from "@/utils/money";

import type { StoreInfo, ZoneModel } from "./mappers";

/**
 * The top bar's messages (FE-01), from store settings: staff can change the
 * free-delivery threshold and switch payment timing at any time (A-5), so
 * nothing here is hard-coded.
 *
 * A zone can set its own free-delivery threshold (CONTRACTS.md F-18), so the
 * store's figure is shown site-wide only when every paid zone actually uses it;
 * otherwise the chosen area's own figure is in the delivery-area picker
 * (Phase 4 integration review ARC-2 / API-2). "From" matches the backend rule
 * ("at or above"). Without the zone list nothing is promised.
 */
export function announcementsFor(info: StoreInfo, zones: readonly ZoneModel[] | null): string[] {
  const messages: string[] = [];
  const threshold = info.freeDeliveryThreshold;
  const paidZones = zones?.filter((zone) => zone.fee !== 0) ?? null;
  if (threshold && paidZones && paidZones.every((zone) => zone.freeDeliveryThreshold === threshold)) {
    messages.push(`Free delivery from ${formatKES(threshold)}`);
  }
  if (info.allowPayOnDelivery) messages.push("Pay on delivery with M-Pesa");
  else if (info.allowPayNow) messages.push("Pay with M-Pesa");
  return messages;
}

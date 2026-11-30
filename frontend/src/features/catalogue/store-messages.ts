import { formatKES } from "@/utils/money";

import type { StoreInfo } from "./mappers";

/**
 * The top bar's messages (FE-01), from store settings only: staff can change
 * the free-delivery threshold and switch payment timing at any time (A-5), so
 * nothing here is hard-coded.
 */
export function announcementsFor(info: StoreInfo): string[] {
  const messages: string[] = [];
  if (info.freeDeliveryThreshold) messages.push(`Free delivery over ${formatKES(info.freeDeliveryThreshold)}`);
  if (info.allowPayOnDelivery) messages.push("Pay on delivery with M-Pesa");
  else if (info.allowPayNow) messages.push("Pay with M-Pesa");
  return messages;
}

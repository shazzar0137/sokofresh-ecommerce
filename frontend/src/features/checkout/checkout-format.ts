import type { OrderStatus, PaymentTiming } from "./checkout-api";

/**
 * Words and times for checkout and order pages. Times from the API carry the
 * +03:00 offset; they are always shown in Nairobi time, whatever the device's
 * own time zone.
 */

const ZONE = "Africa/Nairobi";
const day = new Intl.DateTimeFormat("en-KE", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long" });
const time = new Intl.DateTimeFormat("en-KE", { timeZone: ZONE, hour: "numeric", minute: "2-digit", hour12: true });
const dateTime = new Intl.DateTimeFormat("en-KE", { timeZone: ZONE, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

function valid(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Friday, 18 December" */
export function formatDay(iso: string): string {
  const date = valid(iso);
  return date ? day.format(date) : "";
}

/** "9:00 am" */
export function formatTime(iso: string): string {
  const date = valid(iso);
  return date ? time.format(date).replace(/\s?(AM|PM)$/i, (m) => ` ${m.trim().toLowerCase()}`) : "";
}

/** "9:00 am to 12:00 pm" */
export function formatTimeRange(startIso: string, endIso: string): string {
  return `${formatTime(startIso)} to ${formatTime(endIso)}`;
}

/** "17 Dec 2026, 3:05 pm" */
export function formatDateTime(iso: string): string {
  const date = valid(iso);
  return date ? dateTime.format(date).replace(/\s?(AM|PM)$/i, (m) => ` ${m.trim().toLowerCase()}`) : "";
}

export function formatEta(min: number | null, max: number | null): string | null {
  if (min === null || max === null || min <= 0 || max < min) return null;
  return min === max ? `about ${min} minutes` : `about ${min} to ${max} minutes`;
}

export const PAYMENT_WORDS: Record<PaymentTiming, string> = {
  pay_now: "Pay now",
  pay_on_delivery: "Pay on delivery",
};

/** Customer words for each status (plain, no staff detail). */
export const STATUS_WORDS: Record<OrderStatus, { label: string; explain: string }> = {
  awaiting_payment: { label: "Waiting for payment", explain: "We’re holding your items while you pay." },
  // Contract v0.5.0: backend placeholder wording for WS-4 (F1) to review.
  awaiting_verification: { label: "Checking payment", explain: "We’re checking your M-Pesa code." },
  confirmed: { label: "Confirmed", explain: "We have your order and will start packing it soon." },
  preparing: { label: "Being packed", explain: "We’re picking and packing your items." },
  out_for_delivery: { label: "On the way", explain: "Your rider is bringing your order." },
  delivered: { label: "Delivered", explain: "Your order was delivered. Enjoy!" },
  cancelled: { label: "Cancelled", explain: "This order was cancelled. You haven’t been charged." },
  expired: { label: "Not paid in time", explain: "The payment time ran out, so the items went back on sale." },
};

/** Waiting for payment, but its time has ended: the items are no longer promised (they go back on sale on the shop's next check). */
export const PAYMENT_TIME_ENDED = "The time to pay has run out, so this order won’t be delivered and its items go back on sale. You haven’t been charged.";

export function statusWords(status: string): { label: string; explain: string } {
  return Object.prototype.hasOwnProperty.call(STATUS_WORDS, status) ? STATUS_WORDS[status as OrderStatus] : { label: "Updated", explain: "" };
}

/** One wording for a saved pin that no longer fits its area, from the quote (v0.4.1, CD-10) or from placement. */
export const ADDRESS_OUTSIDE_ZONE_MESSAGE =
  "This address’s pin is no longer inside its delivery area. Please add the address again or choose another.";

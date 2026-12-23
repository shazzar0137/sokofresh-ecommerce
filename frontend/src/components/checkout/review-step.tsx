"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";

import { ApiError, userMessageFor } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { listOrders, placeOrder, type Address, type DeliveryQuote, type DeliverySlot, type Order, type PaymentTiming, type PlaceOrderBody } from "@/features/checkout/checkout-api";
import { ADDRESS_OUTSIDE_ZONE_MESSAGE, formatDay, formatEta, formatTimeRange, PAYMENT_WORDS } from "@/features/checkout/checkout-format";
import { openOrdersLimit, outOfStockLines, problemTotals, type OutOfStockLine, type ProblemTotals } from "@/features/checkout/checkout-problem";
import { answeredBeforeKeyCheck, bodySignature, outcomeUnknown, sendAttempt, startAttempt, type PlaceAttempt } from "@/features/checkout/place-attempt";
import { formatKESOrDash } from "@/utils/money";

import { Notice } from "./notice";
import { OrderTotals, type TotalsView } from "./order-totals";
import { payNowExplanation, PAYMENT_OPENS_SOON } from "./payment-step";

/**
 * The attempt whose outcome is unknown, kept by CheckoutFlow (not this step), so leaving and
 * re-entering the review step cannot lose the key (review finding F-1).
 */
export interface AttemptStore {
  get: () => PlaceAttempt | null;
  set: (attempt: PlaceAttempt | null) => void;
}

export type BackTo = { step: "address" | "delivery" | "payment"; message: string; unavailableTiming?: PaymentTiming };

export interface ReviewItem {
  id: string;
  name: string;
  quantity: number;
}

export interface ReviewStepProps {
  address: Address;
  quote: DeliveryQuote;
  slot: DeliverySlot | null;
  timing: PaymentTiming;
  holdMinutes: number;
  items: ReviewItem[];
  /** Called when a request to place the order is about to be sent. */
  onSending?: () => void;
  onPlaced: (order: Order) => void;
  onBack: (back: BackTo) => void;
  attemptStore: AttemptStore;
  /** Placement problems the customer fixes in the basket (out of stock). */
  basketHref?: string;
}

type Problem =
  | { kind: "price_changed"; totals: ProblemTotals }
  | { kind: "out_of_stock"; lines: OutOfStockLine[] }
  | { kind: "no_answer"; then: "signed_out" | "wait" | null; changed?: boolean; waitSeconds?: number }
  | { kind: "basket_empty"; recent: { reference: string } | null }
  | { kind: "signed_out" }
  | { kind: "too_many_open_orders"; limit: { limit: number; openOrders: number } | null }
  | { kind: "other"; text: string };

/**
 * Step 4: review, then Place order (C-7). The server recalculates everything
 * and is the only judge of success: the confirmation appears only after its
 * 201 (or 200 replay). One Idempotency-Key per attempt (place-attempt.ts);
 * the key is kept only after "no answer", so pressing again repeats that same
 * attempt safely instead of risking a second order.
 */
export function ReviewStep({ address, quote, slot, timing, holdMinutes, items, onSending, onPlaced, onBack, attemptStore, basketHref = "/basket" }: ReviewStepProps) {
  const [expectedTotal, setExpectedTotal] = useState(quote.total_kes);
  const [acceptedTotals, setAcceptedTotals] = useState<ProblemTotals | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [placing, setPlacing] = useState(false);
  const inFlight = useRef(false);
  const placeButton = useRef<HTMLButtonElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const [focusPlace, setFocusPlace] = useState(false);

  // Problems are announced by their alert. Focus moves only when the focused control goes away:
  // to "Use the new total" when Place order is hidden, and back to Place order once accepted.
  useEffect(() => {
    if (problem?.kind === "price_changed") acceptButton.current?.focus();
  }, [problem]);
  useEffect(() => {
    if (focusPlace) placeButton.current?.focus();
  }, [focusPlace]);

  const totals: TotalsView = acceptedTotals
    ? { subtotal: acceptedTotals.subtotal_kes, kitSavings: acceptedTotals.kit_savings_kes, deliveryFee: acceptedTotals.delivery_fee_kes, total: acceptedTotals.total_kes }
    : { subtotal: quote.basket_subtotal_kes, deliveryFee: quote.delivery_fee_kes, total: quote.total_kes };

  const show = (next: Problem) => {
    setProblem(next);
  };

  async function place() {
    if (inFlight.current) return; // double press: one request at a time (the server's idempotency is what makes it safe)
    const body: PlaceOrderBody = { address: address.id, payment_timing: timing, slot: slot?.id ?? null, expected_total_kes: expectedTotal };
    const kept = attemptStore.get();
    const attempt = kept && kept.signature === bodySignature(body) ? kept : startAttempt(body);
    const afterUnknown = kept !== null;
    /** This very request (same key) was sent before without an answer. */
    let unanswered = kept === attempt;
    inFlight.current = true;
    onSending?.();
    setPlacing(true);
    setProblem(null);
    setFocusPlace(false);
    try {
      const order = await sendAttempt(attempt, body, placeOrder, {
        onNoAnswer: () => {
          unanswered = true;
        },
      });
      attemptStore.set(null);
      onPlaced(order);
    } catch (error) {
      if (outcomeUnknown(error)) {
        attemptStore.set(attempt); // same key on the next press: a repeat, never a second order
        show({ kind: "no_answer", then: null });
      } else if ((unanswered || kept) && answeredBeforeKeyCheck(error)) {
        // An earlier send may have placed the order (this request, or one with other choices): keep its key and say so.
        attemptStore.set(unanswered ? attempt : kept);
        const status = (error as ApiError).status;
        show({ kind: "no_answer", then: status === 401 ? "signed_out" : "wait", waitSeconds: (error as ApiError).retryAfterSeconds, changed: !unanswered });
      } else {
        attemptStore.set(null); // a 4xx: the server answered and recorded nothing, so the next press is a new attempt
        await handle(error, afterUnknown);
      }
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  }

  async function handle(error: unknown, afterUnknown: boolean) {
    const code = error instanceof ApiError ? error.code : null;
    switch (code) {
      case "price_changed": {
        const fresh = problemTotals(error);
        if (fresh && fresh.total_kes !== null) show({ kind: "price_changed", totals: fresh });
        else show({ kind: "other", text: "Prices changed. Please go back to your basket and check it." });
        return;
      }
      case "out_of_stock":
        show({ kind: "out_of_stock", lines: outOfStockLines(error) });
        return;
      case "slot_full":
        onBack({ step: "delivery", message: "That delivery time has just filled up. Please choose another." });
        return;
      case "slot_unavailable":
        onBack({ step: "delivery", message: "That delivery time has closed. Please choose another." });
        return;
      case "zone_unavailable":
        onBack({ step: "address", message: `We don’t deliver to ${address.zone.name} right now. Please choose an address in another area.` });
        return;
      case "address_outside_zone":
        onBack({ step: "address", message: ADDRESS_OUTSIDE_ZONE_MESSAGE });
        return;
      case "payment_timing_unavailable":
        onBack({ step: "payment", message: `${PAYMENT_WORDS[timing]} isn’t available right now. Please choose another way to pay.`, unavailableTiming: timing });
        return;
      case "validation_error": {
        const fields = error instanceof ApiError ? error.fieldMessages() : {};
        if (fields.slot) onBack({ step: "delivery", message: "Please choose your delivery time again." });
        else if (fields.address) onBack({ step: "address", message: "Please choose your address again." });
        else show({ kind: "other", text: userMessageFor(error) });
        return;
      }
      case "too_many_open_orders":
        show({ kind: "too_many_open_orders", limit: openOrdersLimit(error) });
        return;
      case "basket_empty":
        // After an unanswered attempt, an empty basket most likely means that attempt placed the order.
        show({ kind: "basket_empty", recent: afterUnknown ? await newestRecentOrder() : null });
        return;
      case "not_authenticated":
        show({ kind: "signed_out" });
        return;
      case "rate_limited":
        show({ kind: "other", text: waitText((error as ApiError).retryAfterSeconds) });
        return;
      default:
        show({ kind: "other", text: userMessageFor(error) });
    }
  }

  const eta = formatEta(quote.eta_min_minutes, quote.eta_max_minutes);
  const priceProblem = problem?.kind === "price_changed";

  return (
    <div className="flex flex-col gap-5">
      <dl className="grid gap-3 text-body text-ink sm:grid-cols-2">
        <div>
          <dt className="font-semibold">Deliver to</dt>
          <dd className="wrap-anywhere">
            {address.label ? `${address.label}: ` : ""}
            {address.address_text}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Delivery</dt>
          <dd>
            {slot ? `${formatDay(slot.starts_at)}, ${formatTimeRange(slot.starts_at, slot.ends_at)}` : eta ? `Fast delivery, arrives in ${eta}` : "Fast delivery, today"}
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Payment</dt>
          <dd>{PAYMENT_WORDS[timing]}</dd>
        </div>
      </dl>

      <section aria-labelledby="review-items" className="flex flex-col gap-2">
        <h3 id="review-items" className="font-semibold text-ink">
          Items
        </h3>
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {items.map((item) => (
            <li key={item.id} className="flex justify-between gap-3 py-2 text-ink">
              <span className="wrap-anywhere">{item.name}</span>
              <span className="shrink-0 tabular-nums">× {item.quantity}</span>
            </li>
          ))}
        </ul>
      </section>

      <OrderTotals totals={totals} />

      {timing === "pay_now" ? (
        <Notice title="Payment opens soon">
          <p>{payNowExplanation(holdMinutes)}</p>
          <p className="text-small">{PAYMENT_OPENS_SOON}</p>
        </Notice>
      ) : null}

      {problem ? (
        <div role="alert">
          <ProblemNotice
            problem={problem}
            basketHref={basketHref}
            acceptRef={acceptButton}
            onAccept={(fresh) => {
              // Accepting new totals is a new decision: the next press is a new attempt (new key).
              setAcceptedTotals(fresh);
              setExpectedTotal(fresh.total_kes!);
              setProblem(null);
              setFocusPlace(true);
            }}
          />
        </div>
      ) : null}

      {!priceProblem ? (
        <div className="flex flex-col gap-2">
          <Button ref={placeButton} size="lg" block className="sm:w-auto sm:self-start" aria-disabled={placing || undefined} onClick={() => void place()}>
            {placing ? "Placing your order…" : "Place order"}
          </Button>
          <p className="text-small text-ink-muted">Prices and stock are checked again when you place the order.</p>
        </div>
      ) : null}
      <p aria-live="polite" className="sr-only">
        {acceptedTotals ? `New total ${formatKESOrDash(acceptedTotals.total_kes)} accepted. Press Place order to order.` : ""}
      </p>
    </div>
  );
}

function ProblemNotice({
  problem,
  basketHref,
  acceptRef,
  onAccept,
}: {
  problem: Problem;
  basketHref: string;
  acceptRef: RefObject<HTMLButtonElement | null>;
  onAccept: (totals: ProblemTotals) => void;
}) {
  switch (problem.kind) {
    case "price_changed":
      return (
        <Notice tone="warning" title="Prices have changed since you started">
          <p>Here is the new total. Nothing has been ordered yet.</p>
          <div className="my-2 rounded-control bg-card p-3">
            <OrderTotals
              label="New order total"
              totals={{ subtotal: problem.totals.subtotal_kes, kitSavings: problem.totals.kit_savings_kes, deliveryFee: problem.totals.delivery_fee_kes, total: problem.totals.total_kes }}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button ref={acceptRef} size="md" onClick={() => onAccept(problem.totals)}>
              Use the new total
            </Button>
            <a href={basketHref} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
              Check my basket
            </a>
          </div>
        </Notice>
      );
    case "out_of_stock":
      return (
        <Notice tone="warning" title="Some items aren’t available in the amounts you chose">
          {problem.lines.length > 0 ? (
            <ul className="list-disc pl-5">
              {problem.lines.map((line) => (
                <li key={line.line_id}>
                  {line.name_en}:{" "}
                  {line.available_quantity === null
                    ? `not enough for ${line.requested_quantity}`
                    : line.available_quantity === 0
                      ? "sold out"
                      : `only ${line.available_quantity} left (you asked for ${line.requested_quantity})`}
                </li>
              ))}
            </ul>
          ) : null}
          <p>Nothing has been ordered. Update your basket, then come back to check out.</p>
          <a href={basketHref} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
            Go to your basket
          </a>
        </Notice>
      );
    case "no_answer":
      return (
        <Notice tone="warning" title="We couldn’t confirm your order">
          <p>
            It may or may not have gone through.{" "}
            {problem.then === "signed_out"
              ? "You’ve been signed out: sign in again and look in your orders before ordering again."
              : problem.changed
                ? `${waitText(problem.waitSeconds)} Look in your orders before you try again.`
                : `${problem.then === "wait" ? `${waitText(problem.waitSeconds)} Then press` : "Press"} Place order again: it repeats the same request, so it can’t make a second order.`}
          </p>
          {problem.then === "signed_out" ? (
            <a href="/sign-in?next=%2Forders" className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
              Sign in to see your orders
            </a>
          ) : (
            <Link href="/orders" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
              See your orders
            </Link>
          )}
        </Notice>
      );
    case "basket_empty":
      return (
        <Notice tone="warning" title="Your basket is empty">
          {problem.recent ? (
            <p>
              Your last try went through: it’s{" "}
              <Link href={`/orders/${encodeURIComponent(problem.recent.reference)}`} className="font-semibold text-brand underline underline-offset-2">
                order {problem.recent.reference}
              </Link>
              .
            </p>
          ) : (
            <p>If you placed this order in another tab, you’ll find it in your orders.</p>
          )}
          <div className="flex flex-wrap gap-4">
            <Link href="/orders" className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
              Your orders
            </Link>
            <Link href="/shop" className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
              Go to the shop
            </Link>
          </div>
        </Notice>
      );
    case "too_many_open_orders":
      return (
        <Notice tone="warning" title="You have too many open orders right now">
          <p>
            {problem.limit
              ? `You already have ${problem.limit.openOrders} ${problem.limit.openOrders === 1 ? "order" : "orders"} on the way or waiting (the most at one time is ${problem.limit.limit}).`
              : "You already have the most orders we can take at one time."}{" "}
            You can place this one when one of them is delivered or cancelled. Nothing has been ordered and your basket is kept.
          </p>
          <Link href="/orders" className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
            See your orders
          </Link>
        </Notice>
      );
    case "signed_out":
      return (
        <Notice tone="warning" title="You’ve been signed out">
          <p>Nothing has been ordered. Sign in again to finish your order.</p>
          <a href="/sign-in?next=%2Fcheckout" className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
            Sign in
          </a>
        </Notice>
      );
    default:
      return <Notice tone="warning" title="We couldn’t place your order">{problem.text ? <p>{problem.text}</p> : null}<p>Nothing has been ordered.</p></Notice>;
  }
}

function waitText(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "Too many attempts. Please wait a moment.";
  if (seconds < 90) return `Too many attempts. Please wait about ${Math.ceil(seconds)} seconds.`;
  if (seconds < 5400) return `Too many attempts. Please wait about ${Math.ceil(seconds / 60)} minutes.`;
  return "Too many attempts. Please try again in a few hours.";
}

/** The customer's newest order if placed in the last 15 minutes (after an unanswered attempt). */
async function newestRecentOrder(): Promise<{ reference: string } | null> {
  try {
    const page = await listOrders(1);
    const newest = page.results[0];
    if (!newest) return null;
    const age = Date.now() - Date.parse(newest.placed_at);
    return age >= 0 && age < 15 * 60_000 ? { reference: newest.reference } : null;
  } catch {
    return null;
  }
}

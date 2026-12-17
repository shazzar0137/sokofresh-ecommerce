"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ApiError, userMessageFor } from "@/api/errors";
import { Button } from "@/components/ui/button";
import { placeOrder, type Address, type DeliveryQuote, type DeliverySlot, type Order, type PaymentTiming, type PlaceOrderBody } from "@/features/checkout/checkout-api";
import { formatDay, formatEta, formatTimeRange, PAYMENT_WORDS } from "@/features/checkout/checkout-format";
import { outOfStockLines, problemTotals, type OutOfStockLine, type ProblemTotals } from "@/features/checkout/checkout-problem";
import { bodySignature, outcomeUnknown, sendAttempt, startAttempt, type PlaceAttempt } from "@/features/checkout/place-attempt";

import { Notice } from "./notice";
import { OrderTotals, type TotalsView } from "./order-totals";
import { payNowExplanation, PAYMENT_OPENS_SOON } from "./payment-step";

export type BackTo = { step: "address" | "delivery" | "payment"; message: string; unavailableTiming?: PaymentTiming };

export interface ReviewStepProps {
  address: Address;
  quote: DeliveryQuote;
  slot: DeliverySlot | null;
  timing: PaymentTiming;
  holdMinutes: number;
  items: { id: string; name: string; quantity: number }[];
  onPlaced: (order: Order) => void;
  onBack: (back: BackTo) => void;
  /** Placement problems the customer fixes in the basket (out of stock). */
  basketHref?: string;
}

type Problem =
  | { kind: "price_changed"; totals: ProblemTotals }
  | { kind: "out_of_stock"; lines: OutOfStockLine[] }
  | { kind: "no_answer" }
  | { kind: "basket_empty" }
  | { kind: "signed_out" }
  | { kind: "other"; text: string };

/**
 * Step 4: review, then Place order (C-7). The server recalculates everything
 * and is the only judge of success: the confirmation appears only after its
 * 201 (or 200 replay). One Idempotency-Key per attempt (place-attempt.ts);
 * the key is kept only after "no answer", so pressing again repeats that same
 * attempt safely instead of risking a second order.
 */
export function ReviewStep({ address, quote, slot, timing, holdMinutes, items, onPlaced, onBack, basketHref = "/basket" }: ReviewStepProps) {
  const [expectedTotal, setExpectedTotal] = useState(quote.total_kes);
  const [acceptedTotals, setAcceptedTotals] = useState<ProblemTotals | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [placing, setPlacing] = useState(false);
  const inFlight = useRef(false);
  const kept = useRef<PlaceAttempt | null>(null);
  const problemRef = useRef<HTMLDivElement>(null);

  // A new problem takes focus, so keyboard and screen-reader users hear it at once.
  useEffect(() => {
    if (problem) problemRef.current?.focus();
  }, [problem]);

  const totals: TotalsView = acceptedTotals
    ? { subtotal: acceptedTotals.subtotal_kes, kitSavings: acceptedTotals.kit_savings_kes, deliveryFee: acceptedTotals.delivery_fee_kes, total: acceptedTotals.total_kes }
    : { subtotal: quote.basket_subtotal_kes, deliveryFee: quote.delivery_fee_kes, total: quote.total_kes };

  const show = (next: Problem) => {
    setProblem(next);
  };

  async function place() {
    if (inFlight.current) return; // double press: one request at a time (the server's idempotency is what makes it safe)
    const body: PlaceOrderBody = { address: address.id, payment_timing: timing, slot: slot?.id ?? null, expected_total_kes: expectedTotal };
    const attempt = kept.current && kept.current.signature === bodySignature(body) ? kept.current : startAttempt(body);
    inFlight.current = true;
    setPlacing(true);
    setProblem(null);
    try {
      const order = await sendAttempt(attempt, body, placeOrder);
      kept.current = null;
      onPlaced(order);
    } catch (error) {
      if (outcomeUnknown(error)) {
        kept.current = attempt; // same key on the next press: a repeat, never a second order
        show({ kind: "no_answer" });
      } else {
        kept.current = null; // a 4xx: the server answered and recorded nothing, so the next press is a new attempt
        handle(error);
      }
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  }

  function handle(error: unknown) {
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
        onBack({ step: "address", message: "This address’s pin is no longer inside its delivery area. Please add the address again or choose another." });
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
      case "basket_empty":
        show({ kind: "basket_empty" });
        return;
      case "not_authenticated":
        show({ kind: "signed_out" });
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
        <div ref={problemRef} tabIndex={-1} role="alert" className="outline-none">
          <ProblemNotice
            problem={problem}
            basketHref={basketHref}
            onAccept={(fresh) => {
              // Accepting new totals is a new decision: the next press is a new attempt (new key).
              setAcceptedTotals(fresh);
              setExpectedTotal(fresh.total_kes!);
              setProblem(null);
            }}
          />
        </div>
      ) : null}

      {!priceProblem ? (
        <div className="flex flex-col gap-2">
          <Button size="lg" block className="sm:w-auto sm:self-start" disabled={placing} aria-disabled={placing || undefined} onClick={() => void place()}>
            {placing ? "Placing your order…" : "Place order"}
          </Button>
          <p className="text-small text-ink-muted">Prices and stock are checked again when you place the order.</p>
        </div>
      ) : null}
      <p aria-live="polite" className="sr-only">
        {placing ? "Placing your order" : ""}
      </p>
    </div>
  );
}

function ProblemNotice({ problem, basketHref, onAccept }: { problem: Problem; basketHref: string; onAccept: (totals: ProblemTotals) => void }) {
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
            <Button size="md" onClick={() => onAccept(problem.totals)}>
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
          <p>It may or may not have gone through. Press Place order again: it repeats the same request, so it can’t make a second order.</p>
        </Notice>
      );
    case "basket_empty":
      return (
        <Notice tone="warning" title="Your basket is empty">
          <p>If you placed this order in another tab, you’ll find it in your orders.</p>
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

"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";

import { ApiError } from "@/api/errors";
import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { LoadFailed, onDemand } from "@/components/checkout/on-demand";
import { OrderTotals } from "@/components/checkout/order-totals";
import type { Order } from "@/features/checkout/checkout-api";
import {
  formatDateTime,
  formatDay,
  formatEta,
  formatTimeRange,
  PAYMENT_WORDS,
  statusWords,
} from "@/features/checkout/checkout-format";
import { useOrder } from "@/features/checkout/checkout-queries";
import { paymentView } from "@/features/payments/payment-view";
import { serverNow, serverTimeKnown } from "@/features/payments/server-clock";
import { formatKESOrDash } from "@/utils/money";

import { OrderStatusBadge } from "./order-status-badge";

/** The pay panel's parts download only for orders that need them (D-102; Coordinator, FG-3). */
const PayPanel = onDemand(() => import("./pay-panel").then((m) => m.PayPanel));
const PayStatus = onDemand(() => import("./pay-status").then((m) => m.PayStatus));

/**
 * One order: confirmation (just placed), detail and tracking. Shows only what
 * the contract gives customers: status history (status and time, no staff
 * notes), the address and lines as placed, and the server's totals.
 */
export function OrderDetail({
  reference,
  justPlaced,
}: {
  reference: string;
  justPlaced: boolean;
}) {
  const order = useOrder(reference);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const loaded = order.data !== undefined;
  // The server's time, not the phone's (KI-054), read on every render: the first order answer sets the
  // difference, so the time left is right from the first view. A 15 s tick re-renders while waiting.
  const [, setTick] = useState(0);
  const now = serverNow();
  // After the customer sends a code, the next payment state's heading takes focus.
  const [codeSent, setCodeSent] = useState(false);
  const waiting = order.data?.status === "awaiting_payment";
  const ends = waiting && order.data?.reserved_until ? Date.parse(order.data.reserved_until) : NaN;
  const { refetch } = order;
  // The time left to pay is shown to the minute; a 15 s tick keeps it close.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      setTick((n) => n + 1);
      // Once the time is over by the server's clock, ask the server every tick until it says so (KI-054).
      if (ends <= serverNow()) void refetch();
    }, 15_000);
    return () => clearInterval(timer);
  }, [waiting, ends, refetch]);

  // Focus the heading once when the order first appears, not on every background refresh.
  useEffect(() => {
    if (loaded && !focused.current) {
      focused.current = true;
      heading.current?.focus();
    }
  }, [loaded]);

  if (order.isPending)
    return <LoadingState label="Loading your order" rows={3} />;
  // A failed background refresh keeps the order (and its payment details) on screen: only a first
  // load that fails, or a 404, replaces the page.
  const refreshFailed = order.isError && order.data !== undefined && !(order.error instanceof ApiError && order.error.status === 404);
  if (order.isError && !refreshFailed) {
    if (order.error instanceof ApiError && order.error.status === 404) {
      return (
        <EmptyState
          headingLevel={1}
          title="We couldn’t find that order"
          description="Check the order number, or see all your orders."
          action={
            <Link
              href="/orders"
              className="font-semibold text-brand underline underline-offset-2"
            >
              Your orders
            </Link>
          }
        />
      );
    }
    return (
      <ErrorState
        title="We couldn’t load your order"
        error={order.error}
        onRetry={() => void order.refetch()}
        headingLevel={1}
      />
    );
  }

  const data = order.data;
  const pay = paymentView(data, now, { serverTimeKnown: serverTimeKnown() });
  // After a send, each new payment state's heading takes focus (so it is read out) until the check ends.
  const settledFocus = () => {
    if (pay?.kind === "paid" || pay?.kind === "refund_due" || pay?.kind === "refunded") setCodeSent(false);
  };
  const panel = pay !== null && pay.kind !== "pay_on_delivery" && pay.kind !== "nothing_to_pay";
  // When the pay panel shows, it says what happened to the money and the order: no second sentence.
  const words = panel ? { ...statusWords(data.status), explain: "" } : statusWords(data.status);
  // The thank-you wording only fits a live order; a reload of an old link shows the plain title.
  const thank =
    justPlaced &&
    pay?.kind !== "ended" &&
    (data.status === "awaiting_payment" || data.status === "confirmed");
  return (
    <article aria-labelledby="order-heading" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1
          id="order-heading"
          ref={heading}
          tabIndex={-1}
          className="font-display text-h1 font-extrabold text-ink outline-none"
        >
          {thank
            ? "Thank you! Your order is placed"
            : `Order ${data.reference}`}
        </h1>
        {thank ? (
          <p className="text-body text-ink">
            Order number{" "}
            <strong className="tabular-nums">{data.reference}</strong>. Keep it
            in case you need to contact us.
          </p>
        ) : null}
        {refreshFailed ? (
          <p role="status" className="text-small text-ink">
            We couldn’t refresh this order, so it may be out of date.{" "}
            <button type="button" className="font-semibold text-brand underline underline-offset-2" onClick={() => void order.refetch()}>
              Try again
            </button>
          </p>
        ) : null}
        {/* Polite live region: a status change found by a background refresh is announced. */}
        <div className="flex flex-wrap items-center gap-3" aria-live="polite">
          <OrderStatusBadge status={data.status} />
          <span className="text-small text-ink-muted">
            Placed {formatDateTime(data.placed_at)}
          </span>
        </div>
        {words.explain ? (
          <p className="text-body text-ink">{words.explain}</p>
        ) : null}
      </div>

      {panel ? (
        <LoadFailed title="This part of the page didn’t load" message="Check your connection, then reload the page. Your order is saved.">
          <Suspense fallback={<LoadingState label="Loading payment" rows={2} />}>
            {pay.kind === "waiting" || pay.kind === "ended" ? (
              <PayPanel order={data} view={pay} now={now} focus={codeSent} onSent={() => setCodeSent(true)} onFocused={settledFocus} />
            ) : (
              <PayStatus order={data} view={pay} now={now} focus={codeSent} onFocused={settledFocus} />
            )}
          </Suspense>
        </LoadFailed>
      ) : null}

      <section aria-labelledby="order-delivery" className="flex flex-col gap-2">
        <h2
          id="order-delivery"
          className="font-display text-h3 font-extrabold text-ink"
        >
          Delivery
        </h2>
        <p className="text-ink wrap-anywhere">
          {data.address.label ? `${data.address.label}: ` : ""}
          {data.address.address_text}
          {data.address.landmark ? ` (landmark: ${data.address.landmark})` : ""}
        </p>
        <p className="text-ink">{deliveryWords(data)}</p>
        <p className="text-ink">
          Payment: {PAYMENT_WORDS[data.payment_timing] ?? "—"}
          {pay?.kind === "pay_on_delivery" ? ". Pay when your order arrives." : null}
        </p>
        {pay?.kind === "nothing_to_pay" ? (
          <p className="text-ink">There’s nothing to pay for this order.</p>
        ) : null}
      </section>

      <section aria-labelledby="order-items" className="flex flex-col gap-2">
        <h2
          id="order-items"
          className="font-display text-h3 font-extrabold text-ink"
        >
          Items
        </h2>
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {data.lines.map((line, index) => (
            <li
              key={`${line.kind}-${line.slug}-${index}`}
              className="flex flex-col gap-1 py-2 text-ink"
            >
              <div className="flex justify-between gap-3">
                <span className="wrap-anywhere">
                  {line.name_en}{" "}
                  <span className="text-ink-muted">× {line.quantity}</span>
                </span>
                <OrderLineTotal amount={line.line_total_kes} />
              </div>
              {line.parts.length > 0 ? (
                <p className="text-small text-ink-muted">
                  Kit:{" "}
                  {line.parts
                    .map((p) => `${p.name_en} × ${p.quantity}`)
                    .join(", ")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
        <OrderTotals
          totals={{
            subtotal: data.totals.subtotal_kes,
            kitSavings: data.totals.kit_savings_kes,
            deliveryFee: data.totals.delivery_fee_kes,
            total: data.totals.total_kes,
          }}
        />
      </section>

      <section aria-labelledby="order-history" className="flex flex-col gap-2">
        <h2
          id="order-history"
          className="font-display text-h3 font-extrabold text-ink"
        >
          Order progress
        </h2>
        <ol className="flex flex-col gap-2 border-l-2 border-brand pl-4">
          {data.history.map((event, index) => (
            <li
              key={`${event.status}-${event.changed_at}-${index}`}
              className="text-ink"
            >
              <span className="font-semibold">
                {statusWords(event.status).label}
              </span>
              <span className="text-small text-ink-muted">
                {" "}
                · {formatDateTime(event.changed_at)}
              </span>
            </li>
          ))}
        </ol>
      </section>

      {/* No prefetch without a tap: prefetching downloads the order list's code in this page's first view (D-102). */}
      <Link
        href="/orders"
        prefetch={false}
        className="self-start font-semibold text-brand underline underline-offset-2"
      >
        All your orders
      </Link>
    </article>
  );
}

function OrderLineTotal({ amount }: { amount: number }) {
  return (
    <span className="shrink-0 tabular-nums">{formatKESOrDash(amount)}</span>
  );
}

function deliveryWords(order: Order): string {
  const { delivery } = order;
  if (delivery.slot)
    return `${delivery.zone.name}: ${formatDay(delivery.slot.starts_at)}, ${formatTimeRange(delivery.slot.starts_at, delivery.slot.ends_at)}`;
  const eta = formatEta(delivery.eta_min_minutes, delivery.eta_max_minutes);
  return `${delivery.zone.name}: fast delivery${eta ? `, usually ${eta} after the order is confirmed` : ""}`;
}

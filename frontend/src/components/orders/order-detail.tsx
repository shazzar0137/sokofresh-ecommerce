"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ApiError } from "@/api/errors";
import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { Notice } from "@/components/checkout/notice";
import { OrderTotals } from "@/components/checkout/order-totals";
import {
  payNowExplanation,
  PAYMENT_OPENS_SOON,
} from "@/components/checkout/payment-step";
import type { Order } from "@/features/checkout/checkout-api";
import {
  formatDateTime,
  formatDay,
  formatEta,
  formatTime,
  formatTimeRange,
  PAYMENT_TIME_ENDED,
  PAYMENT_WORDS,
  statusWords,
} from "@/features/checkout/checkout-format";
import { useOrder } from "@/features/checkout/checkout-queries";
import { formatKESOrDash } from "@/utils/money";

import { OrderStatusBadge } from "./order-status-badge";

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
  const [now, setNow] = useState(() => Date.now());
  const waiting = order.data?.status === "awaiting_payment";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [waiting]);

  // Focus the heading once when the order first appears, not on every background refresh.
  useEffect(() => {
    if (loaded && !focused.current) {
      focused.current = true;
      heading.current?.focus();
    }
  }, [loaded]);

  if (order.isPending)
    return <LoadingState label="Loading your order" rows={3} />;
  if (order.isError) {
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
  const paymentEnds = data.status === "awaiting_payment" && data.reserved_until ? Date.parse(data.reserved_until) : NaN;
  const paymentEnded = paymentEnds <= now; // false when there is no end
  const words = paymentEnded ? { explain: PAYMENT_TIME_ENDED } : statusWords(data.status);
  // The thank-you wording only fits a live order; a reload of an old link shows the plain title.
  const thank =
    justPlaced &&
    !paymentEnded &&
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

      {data.status === "awaiting_payment" && data.reserved_until && !paymentEnded ? (
        <PaymentHold until={data.reserved_until} placedAt={data.placed_at} now={now} />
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
        </p>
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

      <Link
        href="/orders"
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

/** Pay-now hold (A-1): shown only while waiting for payment. Payment itself is Phase 7. */
function PaymentHold({ until, placedAt, now }: { until: string; placedAt: string; now: number }) {
  const end = Date.parse(until);
  const minutes = Number.isNaN(end)
    ? null
    : Math.max(0, Math.ceil((end - now) / 60_000));
  const held = Math.round((end - Date.parse(placedAt)) / 60_000);
  return (
    <Notice tone="warning" title="Payment opens soon">
      <p>
        {minutes === null
          ? null
          : `We’re holding your items until ${formatTime(until)} (about ${minutes} minute${minutes === 1 ? "" : "s"} left).`}
      </p>
      {Number.isFinite(held) && held > 0 ? (
        <p className="text-small">{payNowExplanation(held)}</p>
      ) : null}
      <p className="text-small">{PAYMENT_OPENS_SOON}</p>
    </Notice>
  );
}

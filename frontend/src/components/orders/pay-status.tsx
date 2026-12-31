"use client";

import { Notice } from "@/components/checkout/notice";
import type { Order } from "@/features/checkout/checkout-api";
import { formatTime } from "@/features/checkout/checkout-format";
import { timeLeftWords, type PaymentView } from "@/features/payments/payment-view";

import { PayShell } from "./pay-shell";

/** The pay panel's states with nothing to send (F1, contract v0.5.0). Separate from the code form to keep each first view within 170 kB (D-102). */
export type StatusView = Extract<PaymentView, { kind: "details_unavailable" | "checking" | "late_checking" | "paid" | "refund_due" | "refunded" }>;

const TITLES: Record<StatusView["kind"], string> = {
  details_unavailable: "Payment details aren’t available right now",
  checking: "We’re checking your payment",
  late_checking: "We’re checking your code",
  paid: "Payment received",
  refund_due: "We’ll send your money back",
  refunded: "Your refund has been sent",
};

export function PayStatus({ order, view, now, focus, onFocused }: { order: Order; view: StatusView; now: number; focus?: boolean; onFocused?: () => void }) {
  return (
    <PayShell title={TITLES[view.kind]} focus={focus} onFocused={onFocused}>
      <Body order={order} view={view} now={now} />
    </PayShell>
  );
}

function Body({ order, view, now }: { order: Order; view: StatusView; now: number }) {
  switch (view.kind) {
    case "details_unavailable":
      return (
        <p className="text-ink">
          Please check again in a few minutes.
          {view.until && timeLeftWords(view.until, now) ? ` We’re holding your items until ${formatTime(view.until)}.` : ""}
        </p>
      );
    case "checking":
      return <p className="text-ink">We’re matching your code with our M-Pesa statement. This page updates by itself.</p>;
    case "late_checking":
      return <p className="text-ink">This order has ended, so it won’t be delivered. If your money reached us, we’ll send it back.</p>;
    case "paid":
      // A confirmed order can also have a refund due (paid twice): both facts, never "cancelled".
      return (
        <>
          <p className="text-ink">{order.status === "confirmed" ? "Thank you. Your order is confirmed." : "Thank you."}</p>
          {view.extraRefund === "due" ? (
            <Notice title="A refund is due">
              <p>We received another payment for this order. We’ll send that money back.</p>
            </Notice>
          ) : null}
          {view.extraRefund === "sent" ? <Notice title="Your refund has been sent" /> : null}
        </>
      );
    case "refund_due":
      return <p className="text-ink">We found your payment, and this order won’t be delivered.</p>;
    case "refunded":
      return null;
  }
}

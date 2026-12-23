"use client";

import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { useState } from "react";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/features/checkout/checkout-format";
import { useOrders } from "@/features/checkout/checkout-queries";
import { formatKESOrDash } from "@/utils/money";

import { OrderStatusBadge } from "./order-status-badge";

/** The signed-in customer's orders, newest first (C-8). */
export function OrderList() {
  const [page, setPage] = useState(1);
  const orders = useOrders(page);

  if (orders.isPending)
    return <LoadingState label="Loading your orders" rows={3} />;
  if (orders.isError)
    return (
      <ErrorState
        title="We couldn’t load your orders"
        error={orders.error}
        onRetry={() => void orders.refetch()}
        headingLevel={2}
      />
    );
  if (orders.data.count === 0) {
    return (
      <EmptyState
        icon={
          <ClipboardList aria-hidden="true" className="size-10 text-ink/50" />
        }
        title="No orders yet"
        description="When you place an order, you can follow it here."
        action={
          <Link
            href="/shop"
            prefetch={false}
            className="inline-flex min-h-12 items-center rounded-control bg-brand px-6 font-semibold text-brand-foreground"
          >
            Go to the shop
          </Link>
        }
      />
    );
  }

  return (
    <div
      className="flex flex-col gap-4"
      aria-busy={orders.isFetching || undefined}
    >
      <ul className="flex flex-col gap-3">
        {orders.data.results.map((order) => (
          <li key={order.reference}>
            <Link
              href={`/orders/${encodeURIComponent(order.reference)}`}
              prefetch={false}
              className="flex flex-col gap-2 rounded-card border-2 border-line bg-card p-4 hover:border-brand focus-visible:border-brand"
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-ink tabular-nums">
                  Order {order.reference}
                </span>
                <OrderStatusBadge status={order.status} />
              </span>
              <span className="text-small text-ink-muted">
                {formatDateTime(order.placed_at)} · {order.item_count} item
                {order.item_count === 1 ? "" : "s"} ·{" "}
                {formatKESOrDash(order.total_kes)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {orders.data.previous || orders.data.next ? (
        <nav aria-label="Order pages" className="flex gap-3">
          {/* aria-disabled, not disabled: a focused button that becomes disabled would drop keyboard focus. */}
          <Button
            variant="outline"
            aria-disabled={!orders.data.previous || undefined}
            onClick={() =>
              orders.data.previous && setPage((p) => Math.max(1, p - 1))
            }
          >
            Newer orders
          </Button>
          <Button
            variant="outline"
            aria-disabled={!orders.data.next || undefined}
            onClick={() => orders.data.next && setPage((p) => p + 1)}
          >
            Older orders
          </Button>
          <p aria-live="polite" className="sr-only">{`Page ${page}`}</p>
        </nav>
      ) : null}
    </div>
  );
}

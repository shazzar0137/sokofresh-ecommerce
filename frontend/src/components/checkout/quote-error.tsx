"use client";

import Link from "next/link";

import { ApiError } from "@/api/errors";
import { Button } from "@/components/ui/button";

import { CheckoutLoadError } from "./load-error";

/**
 * The delivery check failed. Loaded only when that happens (D-102: not part of
 * the checkout's first view).
 */
export function QuoteError({ error, onRetry, onChangeAddress }: { error: unknown; onRetry: () => void; onChangeAddress: () => void }) {
  const code = error instanceof ApiError ? error.code : null;
  if (code === "zone_unavailable") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="text-body text-ink">We don’t deliver to this address’s area right now.</p>
        <Button variant="outline" onClick={onChangeAddress}>
          Choose another address
        </Button>
      </div>
    );
  }
  if (code === "basket_empty") {
    return (
      <p role="alert" className="text-body text-ink">
        Your basket is empty.{" "}
        <a href="/shop" className="font-semibold text-brand underline underline-offset-2">
          Go to the shop
        </a>
        . Just placed an order?{" "}
        <Link href="/orders" prefetch={false} className="font-semibold text-brand underline underline-offset-2">
          See your orders
        </Link>
      </p>
    );
  }
  return <CheckoutLoadError title="We couldn’t check delivery for this address" error={error} onRetry={onRetry} />;
}

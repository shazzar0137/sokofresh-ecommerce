"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ShoppingBasket } from "lucide-react";
import Link from "next/link";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { useSession } from "@/features/authentication/session-query";
import { BASKET_QUERY_KEY, useBasket } from "@/features/cart/basket-query";
import { lineName } from "@/features/cart/basket-messages";
import type { ZoneModel } from "@/features/catalogue/mappers";
import type { Address, PaymentTiming } from "@/features/checkout/checkout-api";
import { ADDRESS_OUTSIDE_ZONE_MESSAGE, formatDay, formatTimeRange, PAYMENT_WORDS } from "@/features/checkout/checkout-format";
import { quoteQueryKey, useAddresses, useQuote } from "@/features/checkout/checkout-queries";
import type { PlaceAttempt } from "@/features/checkout/place-attempt";
import { navigateFully } from "@/features/authentication/full-navigation";
import { ApiError } from "@/api/errors";

import { AddressStep } from "./address-step";
import { CheckoutLoadError } from "./load-error";
import { Notice } from "./notice";
import type { AttemptStore, BackTo, ReviewItem } from "./review-step";

// The later steps load when the customer reaches them (D-102: not part of the first view).
const DeliveryStep = lazy(() => import("./delivery-step").then((m) => ({ default: m.DeliveryStep })));
const PaymentStep = lazy(() => import("./payment-step").then((m) => ({ default: m.PaymentStep })));
const ReviewStep = lazy(() => import("./review-step").then((m) => ({ default: m.ReviewStep })));

type Step = "address" | "delivery" | "payment" | "review";


const ORDER: Step[] = ["address", "delivery", "payment", "review"];
const TITLES: Record<Step, string> = { address: "Delivery address", delivery: "Delivery time", payment: "Payment", review: "Review and place order" };

export interface CheckoutFlowProps {
  zones: readonly ZoneModel[];
  paymentOptions: readonly PaymentTiming[];
  holdMinutes: number;
}

/**
 * The checkout (plan §8): address → delivery → payment timing → review →
 * place order. Signed-in customers only (FR-40). Each finished step folds
 * into a summary with a "Change" button; moving on focuses the next step's
 * heading so keyboard and screen-reader users follow along. Changing an
 * earlier step clears the later choices that depend on it.
 */
export function CheckoutFlow(props: CheckoutFlowProps) {
  const session = useSession({ recheck: true });
  // One checkout per customer: when someone else signs in (a shared phone), or
  // the customer signs out, every choice and address held here is dropped
  // (integration review SEC-001).
  // Only this one fact outlives a sign-out: an order may have been placed (no address, no choices).
  const [mayHaveOrdered, setMayHaveOrdered] = useState(false);
  return <CustomerCheckout key={session.data?.id ?? "signed-out"} session={session} mayHaveOrdered={mayHaveOrdered} onUnresolved={setMayHaveOrdered} {...props} />;
}

interface CustomerCheckoutProps extends CheckoutFlowProps {
  session: ReturnType<typeof useSession>;
  mayHaveOrdered: boolean;
  onUnresolved: (unresolved: boolean) => void;
}

function CustomerCheckout({ session, mayHaveOrdered, onUnresolved, zones, paymentOptions, holdMinutes }: CustomerCheckoutProps) {
  const signedIn = session.data != null;
  const basket = useBasket();
  const queryClient = useQueryClient();

  const [step, setStep] = useState<Step>("address");
  const [address, setAddress] = useState<Address | null>(null);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [timing, setTiming] = useState<PaymentTiming | null>(null);
  const [unavailable, setUnavailable] = useState<PaymentTiming[]>([]);
  const [notices, setNotices] = useState<Partial<Record<Step, string>>>({});
  const quote = useQuote(signedIn && address && step !== "address" ? address.id : null);
  // Read the saved addresses alongside the basket (one round trip fewer before the first step).
  useAddresses(signedIn);
  /** An attempt with an unknown outcome survives leaving and re-entering the review step. */
  const attemptRef = useRef<PlaceAttempt | null>(null);
  /** The same fact for rendering: while it is unknown, the review step must stay (its answer may be an empty basket). */
  const [unresolved, setUnresolved] = useState(false);
  /** The items as they were when Place order was pressed, for that time. */
  const [heldItems, setHeldItems] = useState<ReviewItem[] | null>(null);
  const attemptStore: AttemptStore = {
    get: () => attemptRef.current,
    set: (attempt) => {
      attemptRef.current = attempt;
      setUnresolved(attempt !== null);
      onUnresolved(attempt !== null);
    },
  };
  /** After a slot or area problem the quote is being read again: don't offer the old slots meanwhile. */
  const [refreshing, setRefreshing] = useState(false);
  const headings = useRef<Partial<Record<Step, HTMLHeadingElement | null>>>({});
  /** A new object each time, so moving to the step already set (after a derived detour) still moves focus. */
  const [focusStep, setFocusStep] = useState<{ step: Step } | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);

  useEffect(() => {
    if (focusStep) headings.current[focusStep.step]?.focus();
  }, [focusStep]);

  // v0.4.1 (CD-10): the quote re-checks the saved pin like placement does. A pin that no longer
  // fits its area is handled the same way: back to the address step, with the same message.
  // Shown as the address step (derived, no state copy): choosing another address asks for a new quote.
  const quoteOutsideZone = step === "delivery" && quote.error instanceof ApiError && quote.error.code === "address_outside_zone";
  const shownStep: Step = quoteOutsideZone ? "address" : step;
  const shownNotices: Partial<Record<Step, string>> = quoteOutsideZone ? { address: ADDRESS_OUTSIDE_ZONE_MESSAGE } : notices;
  useEffect(() => {
    if (quoteOutsideZone) headings.current.address?.focus();
  }, [quoteOutsideZone]);

  if (placed) {
    // The order exists (server confirmed); the basket is now empty, so don't show the empty-basket page meanwhile.
    return (
      <p role="status" className="text-body font-semibold text-ink">
        Order {placed} placed. Opening your order…
      </p>
    );
  }
  if (session.isPending) return <LoadingState label="Checking you’re signed in" rows={2} />;
  if (session.isError) return <ErrorState title="We couldn’t check your sign-in" error={session.error} onRetry={() => void session.refetch()} headingLevel={2} />;
  if (!signedIn) {
    return (
      <EmptyState
        title="Sign in to check out"
        description={
          mayHaveOrdered
            ? "Your last order may have gone through. Sign in and look in your orders before ordering again."
            : "Your basket is kept. Sign in with your phone number to choose a delivery address and place your order."
        }
        action={
          // A full page load: /sign-in has its own security policy (Turnstile).
          <a href={mayHaveOrdered ? "/sign-in?next=%2Forders" : "/sign-in?next=%2Fcheckout"} className="inline-flex min-h-12 items-center rounded-control bg-brand px-6 font-semibold text-brand-foreground">
            Sign in
          </a>
        }
      />
    );
  }
  if (basket.isPending) return <LoadingState label="Loading your basket" rows={2} />;
  if (basket.isError) return <ErrorState title="We couldn’t load your basket" error={basket.error} onRetry={() => void basket.refetch()} headingLevel={2} />;
  const items: ReviewItem[] = basket.data.lines.map((line) => ({ id: line.id, name: lineName(line), quantity: line.quantity }));
  // An empty basket after an unanswered "Place order" most likely means the order was placed:
  // keep the review step and its message instead of calling the basket empty.
  if (items.length === 0 && !unresolved && !(step === "review" && heldItems)) {
    return (
      <EmptyState
        icon={<ShoppingBasket aria-hidden="true" className="size-10 text-ink/50" />}
        title="Your basket is empty"
        description="Just placed an order? You’ll find it in your orders. Otherwise, add some fresh produce, then come back to check out."
        action={
          <div className="flex flex-wrap items-center justify-center gap-4">
            <a href="/shop" className="inline-flex min-h-12 items-center rounded-control bg-brand px-6 font-semibold text-brand-foreground">
              Go to the shop
            </a>
            <Link href="/orders" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
              See your orders
            </Link>
          </div>
        }
      />
    );
  }

  const options = paymentOptions.filter((t) => !unavailable.includes(t));
  const slot = quote.data?.slots.find((s) => s.id === slotId) ?? null;

  const goTo = (next: Step, notice?: string) => {
    setNotices(notice ? { [next]: notice } : {});
    setStep(next);
    setFocusStep({ step: next });
  };

  const back = ({ step: target, message, unavailableTiming }: BackTo) => {
    if (unavailableTiming) {
      setUnavailable((u) => [...u, unavailableTiming]);
      setTiming(null);
    }
    if (target === "address") {
      setAddress(null);
      setSlotId(null);
    }
    if (target === "delivery") {
      setSlotId(null);
      setRefreshing(true);
      void quote.refetch().finally(() => setRefreshing(false)); // fresh slots and totals
    }
    goTo(target, message);
  };

  const summary: Record<Step, ReactNode> = {
    address: address ? `${address.label ? `${address.label}: ` : ""}${address.address_text} (${address.zone.name})` : null,
    delivery: quote.data ? (slot ? `${formatDay(slot.starts_at)}, ${formatTimeRange(slot.starts_at, slot.ends_at)}` : quote.data.mode === "fast" ? "Fast delivery" : null) : null,
    payment: timing ? PAYMENT_WORDS[timing] : null,
    review: null,
  };

  function body(current: Step): ReactNode {
    switch (current) {
      case "address":
        return (
          <AddressStep
            zones={zones}
            basketZone={basket.data?.zone?.slug ?? null}
            selected={quoteOutsideZone ? null : (address?.id ?? null)}
            notice={null}
            onContinue={(chosen) => {
              if (chosen.id !== address?.id) setSlotId(null);
              // The same address again after a failed quote: start the quote afresh (loading state, no
              // old data or error kept), so a repeated answer is handled, and focused, like a new one.
              else if (quote.isError) void queryClient.resetQueries({ queryKey: quoteQueryKey(chosen.id) });
              setAddress(chosen);
              goTo("delivery");
            }}
          />
        );
      case "delivery":
        if (quote.isPending || refreshing) return <LoadingState label="Checking delivery for this address" rows={2} />;
        if (quote.isError) return <QuoteError error={quote.error} onRetry={() => void quote.refetch()} onChangeAddress={() => back({ step: "address", message: "" })} />;
        return (
          <DeliveryStep
            key={quote.dataUpdatedAt}
            quote={quote.data}
            selectedSlot={slotId}
            notice={null}
            onContinue={(chosen) => {
              setSlotId(chosen);
              goTo("payment");
            }}
          />
        );
      case "payment":
        return (
          <PaymentStep
            options={options}
            holdMinutes={holdMinutes}
            selected={timing}
            notice={null}
            onCheckAgain={() => setUnavailable([])}
            onContinue={(chosen) => {
              setTiming(chosen);
              goTo("review");
            }}
          />
        );
      case "review":
        if (!address || !quote.data || !timing) return null;
        return (
          <ReviewStep
            key={`${quote.dataUpdatedAt}-${timing}-${slotId}`}
            address={address}
            quote={quote.data}
            slot={slot}
            timing={timing}
            holdMinutes={holdMinutes}
            items={items.length > 0 ? items : (heldItems ?? [])}
            onSending={() => setHeldItems((held) => (items.length > 0 ? items : held))}
            onBack={back}
            attemptStore={attemptStore}
            onPlaced={(order) => {
              // The server has confirmed the order (201, or a 200 replay): only now show it.
              setPlaced(order.reference);
              void queryClient.invalidateQueries({ queryKey: BASKET_QUERY_KEY });
              void queryClient.invalidateQueries({ queryKey: ["orders"] });
              // A full page load: the order page gets its own security policy, not checkout's (Maps).
              navigateFully(`/orders/${encodeURIComponent(order.reference)}?placed=1`);
            }}
          />
        );
    }
  }

  return (
    <ol className="flex flex-col gap-4">
      {ORDER.map((current, index) => {
        const position = ORDER.indexOf(shownStep);
        const state = index < position ? "done" : index === position ? "current" : "later";
        return (
          <li key={current} className="rounded-card border-2 border-line bg-surface p-3 sm:p-4 md:p-6" aria-current={state === "current" ? "step" : undefined}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                ref={(el) => {
                  headings.current[current] = el;
                }}
                tabIndex={-1}
                // A problem that sent the customer back here is read with the heading that takes focus.
                aria-describedby={state === "current" && shownNotices[current] ? "checkout-step-notice" : undefined}
                className="font-display text-h3 font-extrabold text-ink outline-none"
              >
                <span className="sr-only">{`Step ${index + 1} of 4:`}</span> <span aria-hidden="true">{`${index + 1}.`}</span> {TITLES[current]}
                {state === "done" ? <span className="sr-only">{" (done)"}</span> : null}
              </h2>
              {state === "done" && current !== "review" ? (
                <Button variant="ghost" size="sm" onClick={() => goTo(current)}>
                  Change <span className="sr-only">{TITLES[current].toLowerCase()}</span>
                </Button>
              ) : null}
            </div>
            {state === "done" && summary[current] ? <p className="mt-1 text-ink wrap-anywhere">{summary[current]}</p> : null}
            {state === "current" ? (
              <div className="mt-4 flex flex-col gap-4">
                {shownNotices[current] ? <Notice id="checkout-step-notice" tone="warning" title={shownNotices[current]} /> : null}
                <Suspense fallback={<LoadingState label={`Loading ${TITLES[current].toLowerCase()}`} rows={2} />}>{body(current)}</Suspense>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function QuoteError({ error, onRetry, onChangeAddress }: { error: unknown; onRetry: () => void; onChangeAddress: () => void }) {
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

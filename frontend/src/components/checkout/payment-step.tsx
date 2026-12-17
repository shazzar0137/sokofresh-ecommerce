"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { PaymentTiming } from "@/features/checkout/checkout-api";
import { PAYMENT_WORDS } from "@/features/checkout/checkout-format";

import { Notice } from "./notice";

export interface PaymentStepProps {
  /** Only the options the store allows now (store settings), never more. */
  options: readonly PaymentTiming[];
  holdMinutes: number;
  selected: PaymentTiming | null;
  notice: string | null;
  onContinue: (timing: PaymentTiming) => void;
  /** Shows options removed after a 409 again (the server checks them anyway). */
  onCheckAgain?: () => void;
}

export function payNowExplanation(holdMinutes: number): string {
  return `We hold your items for ${holdMinutes} minutes after you order, while you pay.`;
}

export const PAYMENT_OPENS_SOON =
  "Payment opens soon: online payment isn’t switched on yet. A pay-now order that isn’t paid within the time is cancelled and its items go back on sale.";

/** Step 3: when the customer pays. Payment itself is Phase 7; this only records the choice. */
export function PaymentStep({ options, holdMinutes, selected, notice, onContinue, onCheckAgain }: PaymentStepProps) {
  const [choice, setChoice] = useState<PaymentTiming | null>(selected && options.includes(selected) ? selected : options.length === 1 ? options[0]! : null);
  const [missing, setMissing] = useState(false);
  const firstRadio = useRef<HTMLInputElement>(null);

  if (options.length === 0) {
    return (
      <Notice tone="warning" title="Ordering is paused right now">
        <p>We aren’t taking payment for new orders at the moment. Please try again later; your basket is kept.</p>
        {onCheckAgain ? (
          <Button variant="outline" size="sm" className="self-start" onClick={onCheckAgain}>
            Check again
          </Button>
        ) : null}
      </Notice>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <div role="alert">
          <Notice tone="warning" title={notice} />
        </div>
      ) : null}
      <fieldset className="flex flex-col gap-2" aria-describedby={missing ? "payment-missing" : undefined}>
        <legend className="mb-1 font-semibold text-ink">When would you like to pay?</legend>
        {options.map((timing, index) => (
          <label key={timing} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border-2 border-line bg-card p-3 has-checked:border-brand">
            <input
              type="radio"
              name="payment-timing"
              ref={index === 0 ? firstRadio : undefined}
              value={timing}
              checked={choice === timing}
              onChange={() => {
                setChoice(timing);
                setMissing(false);
              }}
              className="mt-1 size-5 shrink-0 accent-brand"
            />
            <span className="flex flex-col gap-1">
              <span className="font-bold text-ink">{PAYMENT_WORDS[timing]}</span>
              {timing === "pay_now" ? (
                <>
                  <span className="text-ink">{payNowExplanation(holdMinutes)}</span>
                  <span className="text-small text-ink-muted">{PAYMENT_OPENS_SOON}</span>
                </>
              ) : (
                <span className="text-ink">Pay the rider when your order arrives.</span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      {missing ? (
        <p id="payment-missing" className="text-small font-semibold text-accent">
          Choose when you’ll pay.
        </p>
      ) : null}
      <Button
        size="lg"
        className="self-start"
        onClick={() => {
          if (choice) onContinue(choice);
          else {
            setMissing(true);
            firstRadio.current?.focus(); // the group's description reads the problem
          }
        }}
      >
        Review your order
      </Button>
    </div>
  );
}

"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { DeliveryQuote, DeliverySlot } from "@/features/checkout/checkout-api";
import { formatDay, formatEta, formatTimeRange } from "@/features/checkout/checkout-format";
import { formatKESOrDash } from "@/utils/money";

import { Notice } from "./notice";

export interface DeliveryStepProps {
  quote: DeliveryQuote;
  selectedSlot: string | null;
  /** A problem from placing the order that sent the customer back here (slot full or closed). */
  notice: string | null;
  onContinue: (slot: string | null) => void;
}

/** Days of slots, in the order the server sent them (time order). */
function byDay(slots: readonly DeliverySlot[]): [string, DeliverySlot[]][] {
  const days = new Map<string, DeliverySlot[]>();
  for (const slot of slots) {
    const list = days.get(slot.date) ?? [];
    list.push(slot);
    days.set(slot.date, list);
  }
  return [...days.entries()];
}

/** Step 2: the zone decides fast delivery (an arrival estimate) or a delivery slot (A-4). */
export function DeliveryStep({ quote, selectedSlot, notice, onContinue }: DeliveryStepProps) {
  const available = new Set(quote.slots.filter((s) => s.is_available).map((s) => s.id));
  const [slot, setSlot] = useState<string | null>(selectedSlot && available.has(selectedSlot) ? selectedSlot : null);
  const [missing, setMissing] = useState(false);
  const slotsRef = useRef<HTMLDivElement>(null);
  const fee = quote.delivery_fee_kes === 0 ? "Free delivery" : `Delivery ${formatKESOrDash(quote.delivery_fee_kes)}`;
  const freeNote =
    quote.delivery_fee_kes > 0 && quote.free_delivery_threshold_kes !== null
      ? ` Free on orders of ${formatKESOrDash(quote.free_delivery_threshold_kes)} or more.`
      : "";

  if (quote.has_stock_problems) {
    return (
      <div>
        <Notice tone="warning" title="Some items aren’t available in the amounts in your basket">
          <p>Please update your basket first. Prices and stock are checked again when you order.</p>
          <a href="/basket" className="mt-1 inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-2">
            Go to your basket
          </a>
        </Notice>
      </div>
    );
  }

  if (quote.mode === "fast") {
    const eta = formatEta(quote.eta_min_minutes, quote.eta_max_minutes);
    return (
      <div className="flex flex-col gap-4">
        <Notice title={`Fast delivery to ${quote.zone.name}`}>
          <p>{eta ? `Arrives in ${eta} after you order.` : "Arrives the same day."}</p>
          <p className="font-semibold">
            {fee}.{freeNote}
          </p>
        </Notice>
        <Button size="lg" className="self-start" onClick={() => onContinue(null)}>
          Continue to payment
        </Button>
      </div>
    );
  }

  const days = byDay(quote.slots);
  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <div role="alert">
          <Notice tone="warning" title={notice} />
        </div>
      ) : null}
      <p className="text-body text-ink">
        Choose when we should deliver to {quote.zone.name}. <span className="font-semibold">{fee}.</span>
        {freeNote}
      </p>
      {available.size === 0 ? (
        <Notice tone="warning" title="There are no delivery times left this week">
          <p>Please check again tomorrow, or choose an address in another area.</p>
        </Notice>
      ) : (
        <div ref={slotsRef} className="flex flex-col gap-4" role="group" aria-label="Delivery times" aria-describedby={missing ? "slot-missing" : undefined}>
          {days.map(([date, slots]) => (
            <fieldset key={date} className="flex flex-col gap-2">
              <legend className="mb-1 font-semibold text-ink">{formatDay(slots[0]!.starts_at)}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {slots.map((s) => (
                  <label
                    key={s.id}
                    className="flex min-h-11 items-center gap-3 rounded-control border-2 border-line bg-card px-3 py-2 has-checked:border-brand has-disabled:cursor-not-allowed has-disabled:opacity-60"
                  >
                    <input
                      type="radio"
                      name="delivery-slot"
                      value={s.id}
                      checked={slot === s.id}
                      disabled={!s.is_available}
                      onChange={() => {
                        setSlot(s.id);
                        setMissing(false);
                      }}
                      className="size-5 shrink-0 accent-brand"
                    />
                    <span className="text-ink">
                      {formatTimeRange(s.starts_at, s.ends_at)}
                      {s.is_available ? null : <span className="text-small text-ink-muted"> (full or closed)</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      )}
      {missing ? (
        <p id="slot-missing" className="text-small font-semibold text-accent">
          Choose a delivery time.
        </p>
      ) : null}
      {available.size > 0 ? (
        <Button
          size="lg"
          className="self-start"
          onClick={() => {
            if (slot && available.has(slot)) onContinue(slot);
            else {
              setMissing(true);
              slotsRef.current?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
            }
          }}
        >
          Continue to payment
        </Button>
      ) : null}
    </div>
  );
}

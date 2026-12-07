"use client";


import { Minus, Plus, Trash2 } from "lucide-react";
import { useId, type Ref } from "react";

import { cn } from "@/lib/utils";
import { ignoreKeyRepeat } from "@/utils/key-repeat";

/**
 * The basket's "− 2 +" control (design p3, D-8), used on product and kit
 * cards and in the basket.
 *
 * - Both buttons are named with the item ("Add one more Tomatoes 1kg"); at 1,
 *   the minus button removes the item and says so.
 * - When the plus button cannot be used (stock or the 99 limit), it is
 *   disabled and the reason is shown under the control and linked to it.
 * - While a change is on its way the control is marked busy and ignores
 *   presses (aria-disabled, so keyboard focus stays where it is).
 * - 44 px targets on phones, 36 px from tablet width (WCAG 2.5.8 / analysis §4).
 */
export function QuantityStepper({
  quantity,
  itemName,
  busy = false,
  increaseBlockedReason,
  onIncrease,
  onDecrease,
  tone = "default",
  increaseRef,
  decreaseRef,
  className,
  reasonVisible = true,
}: {
  quantity: number;
  itemName: string;
  busy?: boolean;
  /** Why "+" is not possible (e.g. "Only 3 available"); null/undefined = allowed. */
  increaseBlockedReason?: string | null;
  onIncrease: () => void;
  onDecrease: () => void;
  /** "onDark" for the coloured meal-kit panels. */
  tone?: "default" | "onDark";
  increaseRef?: Ref<HTMLButtonElement>;
  decreaseRef?: Ref<HTMLButtonElement>;
  className?: string;
  /** false: the reason is already shown nearby (basket line); it stays linked for screen readers (UX-4). */
  reasonVisible?: boolean;
}) {
  const reasonId = useId();
  const removes = quantity <= 1;
  const buttonClass = cn(
    "inline-flex size-11 shrink-0 items-center justify-center rounded-pill border-2 md:size-9",
    tone === "onDark" ? "border-current hover:bg-cream/15" : "border-ink text-ink hover:bg-tint",
    "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
  );
  const blocked = Boolean(increaseBlockedReason);
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div role="group" aria-label={`${itemName} in your basket`} aria-busy={busy || undefined} className="inline-flex flex-wrap items-center gap-2">
        <button
          ref={decreaseRef}
          type="button"
          className={buttonClass}
          aria-disabled={busy || undefined}
          onKeyDown={ignoreKeyRepeat}
          onClick={() => {
            if (!busy) onDecrease();
          }}
        >
          {removes ? <Trash2 aria-hidden="true" className="size-4" /> : <Minus aria-hidden="true" className="size-4" />}
          <span className="sr-only">{removes ? `Remove ${itemName} from basket` : `One fewer ${itemName}`}</span>
        </button>
        <span className="min-w-[2ch] text-center font-bold tabular-nums">
          {quantity}
          <span className="sr-only"> in basket</span>
        </span>
        <button
          ref={increaseRef}
          type="button"
          className={buttonClass}
          aria-disabled={busy || blocked || undefined}
          aria-describedby={blocked ? reasonId : undefined}
          onKeyDown={ignoreKeyRepeat}
          onClick={() => {
            if (!busy && !blocked) onIncrease();
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          <span className="sr-only">One more {itemName}</span>
        </button>
      </div>
      {blocked ? (
        <p id={reasonId} className={reasonVisible ? "text-small font-semibold" : "sr-only"}>
          {increaseBlockedReason}
        </p>
      ) : null}
    </div>
  );
}


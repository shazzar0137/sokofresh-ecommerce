import { ShoppingBasket } from "lucide-react";
import Link from "next/link";
import type { Ref } from "react";

import { cn } from "@/lib/utils";

const CLASSES =
  "inline-flex h-11 shrink-0 items-center gap-2 rounded-pill bg-accent px-4 font-semibold text-accent-foreground hover:bg-accent/90";

/**
 * The basket button with its item count. The count comes from the server
 * basket (D-015, F-5); while it is unknown no number is shown, rather than a
 * made-up "0". A link to /basket by default; `asButton` turns it into the
 * button that opens the slide-over basket (live-basket-button.tsx).
 */
export function BasketButton({
  count,
  className,
  asButton = false,
  ref,
  expanded,
  onClick,
  onIntent,
}: {
  count?: number;
  className?: string;
  asButton?: boolean;
  ref?: Ref<HTMLButtonElement>;
  expanded?: boolean;
  onClick?: () => void;
  onIntent?: () => void;
}) {
  const hasCount = typeof count === "number";
  const label = hasCount ? `Basket, ${count} ${count === 1 ? "item" : "items"}` : "Basket";
  const content = (
    <>
      <ShoppingBasket aria-hidden="true" className="size-5" />
      <span aria-hidden="true" className="hidden sm:inline">
        Basket
      </span>
      {/* The count's place is kept before it is known, so nothing moves when it arrives (PERF-7). */}
      <span aria-hidden="true" className={hasCount ? undefined : "invisible"}>
        ({hasCount ? count : 0})
      </span>
    </>
  );
  if (asButton) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        onClick={onClick}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        className={cn(CLASSES, className)}
      >
        {content}
      </button>
    );
  }
  return (
    <Link href="/basket" aria-label={label} className={cn(CLASSES, className)}>
      {content}
    </Link>
  );
}

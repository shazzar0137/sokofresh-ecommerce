import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * "SokoFresh" wordmark: "Soko" in brand green, "Fresh" in accent red (design).
 * With very large text on a phone it may wrap between the two words instead of
 * pushing the basket off screen (WCAG 1.4.4, review A11Y-3).
 */
export function Logo({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      prefetch={false}
      aria-label="SokoFresh home"
      className={cn("inline-flex min-h-11 min-w-0 flex-wrap items-center font-display text-[1.625rem] leading-none font-extrabold tracking-tight md:text-[1.75rem]", className)}
    >
      <span className="text-brand">Soko</span>
      <span className="text-accent">Fresh</span>
    </Link>
  );
}

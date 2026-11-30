import { Search } from "lucide-react";

import { SEARCH_MAX_LENGTH } from "@/features/catalogue/shop-params";
import { cn } from "@/lib/utils";

/**
 * The search form without JavaScript: shown while the interactive SearchBox
 * loads (it reads the address, so Next.js renders it in the browser only).
 * Same markup, so the page does not shift when it is replaced.
 */
export function SearchBoxFallback({ className }: { className?: string }) {
  return (
    <form action="/shop" method="get" role="search" className={cn("relative flex w-full", className)}>
      <label htmlFor="site-search" className="sr-only">
        Search products
      </label>
      <input
        id="site-search"
        name="q"
        type="search"
        enterKeyHint="search"
        maxLength={SEARCH_MAX_LENGTH}
        placeholder="Search sukuma, mangoes, unga…"
        className="h-12 min-w-0 flex-1 rounded-l-pill border-2 border-r-0 border-border-strong bg-card px-5 text-body text-ink placeholder:text-ink-muted"
      />
      <button
        type="submit"
        className="inline-flex h-12 items-center gap-2 rounded-r-pill bg-ink px-4 font-semibold text-cream hover:bg-ink/85 sm:px-6"
      >
        <Search aria-hidden="true" className="size-5 sm:hidden" />
        <span className="sr-only sm:not-sr-only">Search</span>
      </button>
    </form>
  );
}

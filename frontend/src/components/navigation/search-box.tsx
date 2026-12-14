"use client";

import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useId, useState, type KeyboardEvent } from "react";

import { cleanSearchText, SEARCH_MAX_LENGTH, SEARCH_MIN_LENGTH } from "@/features/catalogue/shop-params";
import { cn } from "@/lib/utils";

/**
 * Product search (FE-06).
 *
 * - A plain HTML form that loads /shop?q=…: it works before JavaScript loads,
 *   and the results page has a shareable address. Searching is done by the
 *   backend in English and Swahili (CONTRACTS.md F-17).
 * - On the shop page the box shows the current search, so it survives
 *   navigation and refresh (review UX-5).
 * - While typing (2+ characters) it suggests up to 5 product names (fetched by
 *   search-suggestion-source.tsx, loaded on first focus), using the
 *   ARIA 1.2 combobox pattern: arrow keys move through suggestions, Enter
 *   picks one, Escape closes the list. Suggestions are a shortcut only: if
 *   they fail to load, the form still searches normally.
 */

import type { Suggestion } from "./search-suggestion-source";

const DEBOUNCE_MS = 250;
/** The suggestion fetcher (TanStack Query + API client) loads on first focus, not with the page (FE-62). */
// Suggestions are extra: if their code can't be downloaded, search still works (review FR-1).
const SearchSuggestionSource = lazy(() => import("./search-suggestion-source").catch(() => ({ default: () => null })));

function useDebounced(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

export function SearchBox({ className, defaultValue }: { className?: string; defaultValue?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlQuery = pathname === "/shop" ? (cleanSearchText(searchParams.get("q")) ?? "") : "";

  const [value, setValue] = useState(defaultValue ?? urlQuery);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const statusId = useId();

  // Follow the address: a new search, the back button, or leaving the shop page.
  const [lastUrlQuery, setLastUrlQuery] = useState(urlQuery);
  if (urlQuery !== lastUrlQuery) {
    setLastUrlQuery(urlQuery);
    setValue(urlQuery);
    setOpen(false);
  }

  const term = cleanSearchText(useDebounced(value, DEBOUNCE_MS)) ?? "";
  const enabled = open && Array.from(term).length >= SEARCH_MIN_LENGTH;
  const [wantSuggestions, setWantSuggestions] = useState(false);
  // null = not loaded yet for this term; [] = loaded, no matches.
  const [results, setResults] = useState<{ term: string; list: Suggestion[] } | null>(null);
  const onResults = useCallback((forTerm: string, list: Suggestion[] | null) => setResults(list ? { term: forTerm, list } : null), []);
  // Only results for what is in the box now: never stale ones while it is being cleared (A11Y-7).
  const current = cleanSearchText(value) ?? "";
  const fresh = enabled && results !== null && results.term === term && term === current ? results.list : null;
  const suggestions = fresh ?? [];
  const noMatches = fresh !== null && fresh.length === 0;
  const expanded = open && suggestions.length > 0;

  function go(q: string) {
    const cleaned = cleanSearchText(q);
    setOpen(false);
    setActive(-1);
    router.push(cleaned ? `/shop?q=${encodeURIComponent(cleaned)}` : "/shop");
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      if (suggestions.length) setActive((i) => (i + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (suggestions.length) setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (event.key === "Escape") {
      if (expanded) {
        event.preventDefault();
        setOpen(false);
        setActive(-1);
      }
    } else if (event.key === "Enter" && expanded && active >= 0 && suggestions[active]) {
      event.preventDefault();
      const picked = suggestions[active].name;
      setValue(picked);
      go(picked);
    }
  }

  return (
    <form
      action="/shop"
      method="get"
      role="search"
      className={cn("relative flex w-full", className)}
      onSubmit={(event) => {
        event.preventDefault();
        go(value);
      }}
    >
      <label htmlFor="site-search" className="sr-only">
        Search products
      </label>
      <input
        id="site-search"
        name="q"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={statusId}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={SEARCH_MAX_LENGTH}
        value={value}
        onChange={(event) => {
          setWantSuggestions(true);
          setValue(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          setOpen(true);
          setWantSuggestions(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Search sukuma, mangoes, unga…"
        className="h-12 min-w-0 flex-1 rounded-l-pill border-2 border-r-0 border-border-strong bg-card px-5 text-body text-ink placeholder:text-ink-muted [&::-webkit-search-cancel-button]:appearance-none"
      />
      <button
        type="submit"
        className="inline-flex h-12 items-center gap-2 rounded-r-pill bg-ink px-4 font-semibold text-cream hover:bg-ink/85 sm:px-6"
      >
        <Search aria-hidden="true" className="size-5 sm:hidden" />
        <span className="sr-only sm:not-sr-only">Search</span>
      </button>
      {wantSuggestions ? (
        <Suspense fallback={null}>
          <SearchSuggestionSource term={term} enabled={enabled} onResults={onResults} />
        </Suspense>
      ) : null}
      <p id={statusId} role="status" className="sr-only">
        {expanded
          ? `${suggestions.length} ${suggestions.length === 1 ? "suggestion" : "suggestions"}, use the arrow keys to choose`
          : open && noMatches
            ? "No product names match. Press Enter to search anyway."
            : ""}
      </p>
      {/* Visual copy; screen readers get the same words from the status region above. */}
      {open && noMatches ? (
        <p aria-hidden="true" className="absolute top-full right-0 left-0 z-30 mt-2 rounded-card border-2 border-border-strong bg-card px-4 py-3 text-small text-ink-muted shadow-card">
          No product names match. Press Enter to search anyway.
        </p>
      ) : null}
      <ul
        id={listId}
        role="listbox"
        aria-label="Search suggestions"
        hidden={!expanded}
        className="absolute top-full right-0 left-0 z-30 mt-2 overflow-hidden rounded-card border-2 border-border-strong bg-card py-1 shadow-card"
      >
        {suggestions.map((s, index) => (
          <li
            key={s.slug}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            // Keep focus in the input while the pointer picks an option.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setValue(s.name);
              go(s.name);
            }}
            className={cn(
              "flex min-h-11 cursor-pointer flex-col justify-center border-l-4 px-4 py-2",
              // The highlight is the focus indicator here (aria-activedescendant): a 4 px ink bar,
              // well above 3:1 against white, not only a pale background (WCAG 1.4.11, 2.4.7; A11Y-2).
              index === active ? "border-ink bg-tint" : "border-transparent hover:bg-tint",
            )}
          >
            <span className="font-semibold text-ink">{s.name}</span>
            {s.localName && s.localName.toLocaleLowerCase() !== s.name.toLocaleLowerCase() ? (
              <span lang="sw" className="text-small text-ink-muted">
                {s.localName}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </form>
  );
}

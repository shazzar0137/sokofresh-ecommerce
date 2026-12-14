"use client";

import { Check, Search, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useId, useMemo, useRef, useState } from "react";

import { COUNTY_LABELS, type ZoneModel } from "@/features/catalogue/mappers";
import { cn } from "@/lib/utils";

import { deliveryEstimate, deliveryFee, zoneMatches } from "./delivery-messages";

/**
 * The area list dialog, loaded only when the visitor first opens the picker
 * (it brings Radix Dialog's focus trap and scroll lock, ~35 KB): see
 * delivery-area-picker.tsx.
 *
 * Radix Dialog provides the accessible dialog behaviour: focus moves into it
 * and is trapped, Escape closes it, focus returns to the button that opened
 * it, and the rest of the page is hidden from screen readers while it is open.
 */
export default function DeliveryAreaDialog({
  zones,
  selectedSlug,
  onSelect,
  onClose,
}: {
  zones: readonly ZoneModel[];
  selectedSlug: string | null;
  onSelect: (slug: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const resultsId = useId();
  const searchRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => {
    const matching = zones.filter((z) => zoneMatches(z, COUNTY_LABELS[z.county], query));
    return (Object.keys(COUNTY_LABELS) as ZoneModel["county"][])
      .map((county) => ({ county, zones: matching.filter((z) => z.county === county) }))
      .filter((g) => g.zones.length > 0);
  }, [zones, query]);
  const matchCount = groups.reduce((n, g) => n + g.zones.length, 0);

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Dialog.Content
          // Start in the area search, the most likely next action (Radix would focus the Close button).
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchRef.current?.focus();
          }}
          // The picker puts focus back on its button after closing.
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-y-auto overscroll-contain rounded-t-panel bg-cream shadow-card outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[80dvh] sm:w-[min(32rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-panel"
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 pt-5 pb-4">
            <div>
              <Dialog.Title className="font-display text-h3 font-extrabold text-ink">Where should we deliver?</Dialog.Title>
              <Dialog.Description className="mt-1 text-small text-ink-muted">
                Choose your area to see delivery times and fees. You confirm the exact address at checkout.
              </Dialog.Description>
            </div>
            <Dialog.Close className="inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-ink hover:bg-tint">
              <X aria-hidden="true" className="size-6" />
              <span className="sr-only">Close</span>
            </Dialog.Close>
          </div>

          <div className="px-5 pt-4">
            <label htmlFor={searchId} className="text-small font-semibold text-ink">
              Search areas
            </label>
            <div className="relative mt-1">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-ink-muted" />
              <input
                ref={searchRef}
                id={searchId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value.slice(0, 60))}
                aria-controls={resultsId}
                autoComplete="off"
                placeholder="e.g. Kilimani, Ruaka, Kitengela"
                className="h-12 w-full rounded-control border-2 border-border-strong bg-card pr-3 pl-10 text-body text-ink placeholder:text-ink-muted"
              />
            </div>
            <p role="status" className="sr-only">
              {query ? `${matchCount} ${matchCount === 1 ? "area matches" : "areas match"}` : ""}
            </p>
          </div>

          {/* The whole sheet scrolls as one (above): with large text the title, search and
              note can fill it, and a separate list scroller would get no room (R-8). */}
          <div id={resultsId} className="px-5 py-4">
            {groups.length === 0 ? (
              <p className="rounded-card bg-tint p-4 text-small text-ink-muted">
                No area matches “{query}”. Check the spelling, or see the note below.
              </p>
            ) : (
              groups.map((group) => (
                <section key={group.county} aria-label={`${COUNTY_LABELS[group.county]} County`} className="mb-4 last:mb-0">
                  <h3 className="mb-2 text-caption font-bold tracking-wide text-ink-muted uppercase">
                    {COUNTY_LABELS[group.county]} County
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {group.zones.map((zone) => {
                      const isSelected = zone.slug === selectedSlug;
                      const estimate = deliveryEstimate(zone);
                      const fee = deliveryFee(zone);
                      return (
                        <li key={zone.slug}>
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => onSelect(zone.slug)}
                            className={cn(
                              "flex w-full items-start gap-3 rounded-card border-2 bg-card p-3 text-left hover:bg-tint",
                              isSelected ? "border-brand" : "border-line",
                            )}
                          >
                            <span className="flex-1">
                              <span className="block font-semibold text-ink">{zone.name}</span>
                              {zone.coverage ? <span className="block text-small text-ink-muted">{zone.coverage}</span> : null}
                              <span className="mt-1 block text-small text-brand">{estimate.headline}</span>
                              {fee ? <span className="block text-small text-ink-muted">{fee}</span> : null}
                            </span>
                            {isSelected ? <Check aria-hidden="true" className="size-5 shrink-0 text-brand" /> : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>

          <div className="border-t border-line px-5 py-4 text-small text-ink-muted">
            <p>
              <strong className="text-ink">My area isn’t listed.</strong> We deliver in Nairobi County and parts of
              Kiambu, Kajiado and Machakos, and add areas as we grow.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

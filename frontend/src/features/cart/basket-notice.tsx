"use client";

import { X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { BASKET_UNAVAILABLE_MESSAGE } from "./basket-availability";

/**
 * One shared message for Add presses while the basket does not exist yet
 * (Phase 5), instead of a notice inside every card (reviews UX-1, A11Y-4):
 *
 * - a single polite live region for the whole page, so screen readers hear
 *   one clear message, and hear it again on every press (it is cleared and
 *   re-filled);
 * - shown at the bottom of the screen and cleared after a few seconds, so it
 *   never stretches product cards or piles up.
 */

const SHOW_MS = 7000;
let current: { id: number; text: string } | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit(value: typeof current) {
  current = value;
  for (const listener of listeners) listener();
}

/** Called by the Add controls. `itemName` is the product or kit the visitor tried to add. */
export function announceBasketUnavailable(itemName: string): void {
  // Clear first, then fill on the next frame, so a repeated press is announced again.
  emit(null);
  const id = nextId++;
  setTimeout(() => emit({ id, text: `${itemName}: not added. ${BASKET_UNAVAILABLE_MESSAGE}` }), 50);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function BasketNoticeRegion() {
  const notice = useSyncExternalStore(subscribe, () => current, () => null);
  const [hiddenId, setHiddenId] = useState<number | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setHiddenId(notice.id), SHOW_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const visible = notice !== null && hiddenId !== notice.id;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      {/* The live region itself is always present (screen readers need it before the text arrives). */}
      <div role="status" aria-live="polite" className="w-full max-w-md">
        {visible ? (
          <div className="surface-dark pointer-events-auto flex items-start gap-3 rounded-card bg-ink px-4 py-3 text-small text-cream shadow-card">
            <p className="flex-1">{notice.text}</p>
            <button
              type="button"
              onClick={() => setHiddenId(notice.id)}
              className="-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-pill hover:bg-cream/10"
            >
              <X aria-hidden="true" className="size-5" />
              <span className="sr-only">Dismiss message</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** For tests only. */
export function __resetBasketNoticeForTests(): void {
  current = null;
  nextId = 1;
}

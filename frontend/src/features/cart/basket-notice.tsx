"use client";

import { X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * One shared message area for basket results ("Added Tomatoes 1kg…",
 * "Only 3 available…", "Checkout opens soon"), instead of a notice inside every
 * card (Phase 4 reviews UX-1, A11Y-4):
 *
 * - a single polite live region for the whole page, so screen readers hear
 *   one clear message, and hear it again on every press (it is cleared and
 *   re-filled);
 * - shown at the bottom of the screen and cleared after a few seconds, so it
 *   never stretches product cards or piles up.
 *
 * Messages are only sent after the API has answered: a success is never
 * announced before the server confirms it.
 */

const SHOW_MS = 7000;
export type NoticeTone = "info" | "error";
let current: { id: number; text: string; tone: NoticeTone } | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit(value: typeof current) {
  current = value;
  for (const listener of listeners) listener();
}

/** Shows (and announces) one message. */
export function announceBasket(text: string, tone: NoticeTone = "info"): void {
  // Clear first, then fill on the next frame, so a repeated message is announced again.
  emit(null);
  const id = nextId++;
  setTimeout(() => emit({ id, text, tone }), 50);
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
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4">
      {/* The live region itself is always present (screen readers need it before the text arrives). */}
      <div role="status" aria-live="polite" data-basket-notice className="w-full max-w-md">
        {visible ? (
          <div
            data-tone={notice.tone}
            className="surface-dark pointer-events-auto flex items-start gap-3 rounded-card bg-ink px-4 py-3 text-small text-cream shadow-card data-[tone=error]:border-l-4 data-[tone=error]:border-accent"
          >
            <p className="flex-1">
              {notice.tone === "error" ? <span className="sr-only">Problem: </span> : null}
              {notice.text}
            </p>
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

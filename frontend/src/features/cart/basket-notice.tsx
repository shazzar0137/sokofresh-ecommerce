"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * One shared message area for basket and sign-in results ("Added Tomatoes
 * 1kg…", "Only 3 available…", "Checkout opens soon"), instead of a notice in
 * every card (Phase 4 reviews UX-1, A11Y-4):
 *
 * - a single polite live region holding only the message text (the Dismiss
 *   button sits outside it, so it is not read with every message; review
 *   Phase 5 A11Y-6); cleared and re-filled so a repeated message is heard again;
 * - shown at the bottom of the screen. Information goes after 10 s; a problem
 *   stays until dismissed (WCAG 2.2.1, A11Y-4). Escape dismisses it;
 * - it never covers the control that has keyboard focus: while shown, a
 *   focused element under it is scrolled clear (WCAG 2.4.11, A11Y-2);
 * - `visible: false` announces without showing, for text already on screen
 *   next to the control (UX-2).
 *
 * Messages are only sent after the API has answered: a success is never
 * announced before the server confirms it.
 */

const INFO_MS = 10_000;
export type NoticeTone = "info" | "error";
interface Notice {
  id: number;
  text: string;
  tone: NoticeTone;
  visible: boolean;
}
let current: Notice | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit(value: Notice | null) {
  current = value;
  for (const listener of listeners) listener();
}

/** Shows (and announces) one message. */
export function announceBasket(text: string, tone: NoticeTone = "info", { visible = true }: { visible?: boolean } = {}): void {
  // Clear first, then fill on the next frame, so a repeated message is announced again.
  emit(null);
  const id = nextId++;
  setTimeout(() => emit({ id, text, tone, visible }), 50);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Scrolls the focused element clear of the message box, if the box covers it. */
function keepFocusClear(box: HTMLElement | null) {
  const focused = document.activeElement;
  if (!box || !(focused instanceof HTMLElement) || focused === document.body || box.contains(focused)) return;
  const a = focused.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const overlaps = a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
  if (overlaps) focused.scrollIntoView({ block: "center" });
}

export function BasketNoticeRegion() {
  const notice = useSyncExternalStore(subscribe, () => current, () => null);
  const [hiddenId, setHiddenId] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const shown = notice !== null && notice.visible && hiddenId !== notice.id;

  useEffect(() => {
    if (!notice || notice.tone === "error") return;
    const timer = setTimeout(() => setHiddenId(notice.id), INFO_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!shown || !notice) return;
    const box = boxRef.current;
    requestAnimationFrame(() => keepFocusClear(box));
    const onFocus = () => keepFocusClear(box);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHiddenId(notice.id);
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey);
    };
  }, [shown, notice]);

  return (
    <div data-basket-notice className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4">
      <div
        ref={boxRef}
        data-tone={notice?.tone}
        className={
          shown
            ? "surface-dark pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-card bg-ink px-4 py-3 text-small text-cream shadow-card data-[tone=error]:border-l-4 data-[tone=error]:border-accent"
            : "w-full max-w-md"
        }
      >
        {/* The live region itself is always present (screen readers need it before the text arrives). */}
        <div role="status" aria-live="polite" className={shown ? "flex-1" : "sr-only"}>
          {notice && hiddenId !== notice.id ? (
            <p>
              {notice.tone === "error" ? <span className="sr-only">Problem: </span> : null}
              {notice.text}
            </p>
          ) : null}
        </div>
        {shown ? (
          <button
            type="button"
            onClick={() => setHiddenId(notice.id)}
            className="-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-pill hover:bg-cream/10"
          >
            <X aria-hidden="true" className="size-5" />
            <span className="sr-only">Dismiss message</span>
          </button>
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

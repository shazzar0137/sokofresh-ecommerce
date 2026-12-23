"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { currentNotice, dismissNotice, subscribe } from "./notice-store";

const INFO_MS = 10_000;
/** Overlays that take the first Escape: Radix dialogs and the Account panel. */
const OPEN_OVERLAY = '[role="dialog"][data-state="open"], [data-account-panel]';

/** Scrolls the focused element clear of the message box, if the box covers it. */
function keepFocusClear(box: HTMLElement | null) {
  const focused = document.activeElement;
  if (!box || !(focused instanceof HTMLElement) || focused === document.body || box.contains(focused)) return;
  const a = focused.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const overlaps = a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
  if (overlaps) focused.scrollIntoView({ block: "center" });
}

export default function NoticeRegion() {
  const notice = useSyncExternalStore(subscribe, currentNotice, () => null);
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
    // Only keyboard focus is moved clear of the message (WCAG 2.4.11). Focus from a mouse or
    // touch press lands between the press and the release: scrolling then moves the button
    // away from under the pointer and the click is lost (KI-048, found by the WS-4 real-API test).
    let pointerFocus = false;
    const onPointer = () => {
      pointerFocus = true;
    };
    const onFocus = () => {
      if (!pointerFocus) keepFocusClear(box);
    };
    const onKey = (event: KeyboardEvent) => {
      pointerFocus = false;
      if (event.key === "Escape") {
        // One Escape does one thing: with an overlay open (basket drawer, area
        // sheet, Account panel) it closes that, and a second Escape hides the
        // message (UI-5). This listener runs on window in the capture phase, so
        // before Radix's own (document, capture) removes the dialog; otherwise
        // the dialog is already gone when we look (re-review).
        if (document.querySelector(OPEN_OVERLAY)) return;
        dismissNotice();
        setHiddenId(notice.id);
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("focusin", onFocus);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("keydown", onKey, { capture: true });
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
            onClick={() => {
              dismissNotice();
              setHiddenId(notice.id);
            }}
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


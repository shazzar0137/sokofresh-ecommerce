"use client";

import { lazy, Suspense, useSyncExternalStore } from "react";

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

export { announceBasket, __resetBasketNoticeForTests, type NoticeTone } from "./notice-store";
import { currentNotice, subscribe } from "./notice-store";

// If the message area's code can't be downloaded (weak connection, or a new
// release replaced the file), a plain live region still reads the messages,
// instead of the page failing (review FR-1).
const NoticeRegion = lazy(() => import("./notice-region").catch(() => ({ default: PlainNoticeRegion })));

function PlainNoticeRegion() {
  const notice = useSyncExternalStore(subscribe, currentNotice, () => null);
  return (
    <div role="status" data-basket-notice className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md empty:hidden">
      {notice ? <p className="rounded-card bg-ink p-4 text-small text-white shadow-card">{notice.text}</p> : null}
    </div>
  );
}

/** Mounted once in the layout. */
export function BasketNoticeRegion() {
  return (
    <Suspense fallback={null}>
      <NoticeRegion />
    </Suspense>
  );
}

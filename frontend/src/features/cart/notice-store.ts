/**
 * The shared message area's store (see basket-notice.tsx). Tiny and part of
 * the first page load, so any code can announce; the area that shows the
 * messages loads straight after the page (JS budget, D-072).
 */
export type NoticeTone = "info" | "error";
export interface Notice {
  id: number;
  text: string;
  tone: NoticeTone;
  visible: boolean;
}
let current: Notice | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

/** The message being shown, if any. */
export function currentNotice(): Notice | null {
  return current;
}

function emit(value: Notice | null) {
  current = value;
  for (const listener of listeners) listener();
}

/** An error the customer has not dismissed yet (review FR-9). */
let openError: string | null = null;
/** The message waiting for the next frame: a newer one (or a reset) replaces it. */
let pending: ReturnType<typeof setTimeout> | null = null;

/** Shows (and announces) one message. */
export function announceBasket(text: string, tone: NoticeTone = "info", { visible = true }: { visible?: boolean } = {}): void {
  if (tone === "error") {
    openError = visible ? text : null;
  } else if (!visible) {
    // A message only for screen readers takes the error's place: it is no longer
    // on screen, so it isn't brought back later (re-review RR3-3).
    openError = null;
  } else if (openError) {
    // Later good news is added after the error, not put in its place, so the
    // customer still learns what failed; it stays until dismissed.
    text = `${openError} ${text}`;
    tone = "error";
  }
  // Clear first, then fill on the next frame, so a repeated message is announced again.
  emit(null);
  const id = nextId++;
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    emit({ id, text, tone, visible });
  }, 50);
}

/** The customer dismissed the message shown. */
export function dismissNotice(): void {
  openError = null;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}


/** For tests only. */
export function __resetBasketNoticeForTests(): void {
  openError = null;
  if (pending) clearTimeout(pending);
  pending = null;
  emit(null);
  nextId = 1;
}

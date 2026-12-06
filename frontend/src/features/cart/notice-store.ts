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

/** Shows (and announces) one message. */
export function announceBasket(text: string, tone: NoticeTone = "info", { visible = true }: { visible?: boolean } = {}): void {
  // Clear first, then fill on the next frame, so a repeated message is announced again.
  emit(null);
  const id = nextId++;
  setTimeout(() => emit({ id, text, tone, visible }), 50);
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}


/** For tests only. */
export function __resetBasketNoticeForTests(): void {
  emit(null);
  nextId = 1;
}

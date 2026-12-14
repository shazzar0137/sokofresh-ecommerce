/**
 * Keeps the shop's other open tabs in step (Phase 5 adversarial review ADV-F-1,
 * ADV-F-2): after a basket change, a sign-in or a sign-out in one tab, the
 * others read the basket again (and, on sign-out, stop showing the account's
 * basket at once). Uses the browser's own BroadcastChannel (same site, same
 * browser only); messages carry only the event name, never basket or account data.
 */
export type TabEvent = "basket-changed" | "signed-in" | "signed-out";

const CHANNEL_NAME = "sokofresh:basket";
const EVENTS: readonly TabEvent[] = ["basket-changed", "signed-in", "signed-out"];
let channel: BroadcastChannel | null | undefined;

function getChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    try {
      channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL_NAME);
    } catch {
      channel = null;
    }
  }
  return channel;
}

/** Tells the other tabs (never this one) what happened. */
export function tellOtherTabs(event: TabEvent): void {
  try {
    getChannel()?.postMessage(event);
  } catch {
    // Not supported or closed: the other tabs catch up when they are next used.
  }
}

/** Runs `callback` for events from the other tabs; returns the unsubscribe. */
export function onOtherTabs(callback: (event: TabEvent) => void): () => void {
  const c = getChannel();
  if (!c) return () => {};
  const onMessage = (message: MessageEvent) => {
    if (EVENTS.includes(message.data as TabEvent)) callback(message.data as TabEvent);
  };
  c.addEventListener("message", onMessage);
  return () => c.removeEventListener("message", onMessage);
}

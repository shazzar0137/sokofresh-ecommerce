/**
 * Holds basket changes in every tab while a sign-in code is being confirmed
 * (Stage A FE-2, KI-028 b/c): a change sent at that moment with the old guest
 * cookie could land in the wrong basket or sign the customer out again. The
 * hold lives in localStorage, so every tab sees it the moment it tries to
 * write (also a tab whose basket code loads later). It holds only an expiry
 * time and a random id for the tab that set it, nothing about the customer.
 *
 * It ends when the sign-in tab has finished, and expires by itself so a closed
 * or crashed tab can never block anyone; a value further ahead than one hold
 * (a clock set back) is ignored and removed (re-review SAF-3).
 */
const KEY = "sokofresh:sign-in-hold";
/**
 * One step's worth: a code confirmation (15 s timeout) or the basket read after
 * it (15 s); the sign-in tab renews the hold between the two (re-review SAF-2).
 */
export const MAX_HOLD_MS = 20_000;

const tabId = Math.random().toString(36).slice(2);

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function read(): { until: number; owner: string } | null {
  const raw = store()?.getItem(KEY);
  if (!raw) return null;
  const [until, owner = ""] = raw.split(":");
  const value = Number(until);
  if (!Number.isFinite(value) || value > Date.now() + MAX_HOLD_MS) {
    try {
      store()?.removeItem(KEY); // not one we could have set: ignore it
    } catch {
      // Nothing to do.
    }
    return null;
  }
  return { until: value, owner };
}

/** Starts (or renews) this tab's hold. */
export function startSignInHold(): void {
  try {
    store()?.setItem(KEY, `${Date.now() + MAX_HOLD_MS}:${tabId}`);
  } catch {
    // Storage unavailable: no hold (the server still decides; worst case one refused change).
  }
}

/** Ends the hold if this tab set it (another tab's sign-in keeps its own). */
export function endSignInHold(): void {
  try {
    if (read()?.owner === tabId) store()?.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}

export function isSignInHeld(): boolean {
  return (read()?.until ?? 0) > Date.now();
}

/** Resolves when no sign-in is in progress; true if it had to wait. */
export function waitForSignIn(): Promise<boolean> {
  if (!isSignInHeld()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const check = () => {
      if (isSignInHeld()) return;
      clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      resolve(true);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === KEY || event.key === null) check();
    };
    const timer = setInterval(check, 200);
    window.addEventListener("storage", onStorage);
  });
}

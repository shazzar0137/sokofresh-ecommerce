/**
 * Holds basket changes in every tab while a sign-in code is being confirmed
 * (Stage A FE-2, KI-028 b/c): a change sent at that moment with the old guest
 * cookie could land in the wrong basket or sign the customer out again. The
 * hold lives in localStorage, so every tab sees it the moment it tries to
 * write (also a tab whose basket code loads later). It ends when the sign-in
 * tab has finished, and it expires by itself so a closed or crashed tab can
 * never block anyone. It holds only an expiry time, nothing about the customer.
 */
const KEY = "sokofresh:sign-in-hold";
/** Longer than a code confirmation can take (15 s timeout) plus the basket read after it. */
export const MAX_HOLD_MS = 20_000;

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function holdUntil(): number {
  const value = Number(store()?.getItem(KEY));
  return Number.isFinite(value) ? value : 0;
}

export function startSignInHold(): void {
  try {
    store()?.setItem(KEY, String(Date.now() + MAX_HOLD_MS));
  } catch {
    // Storage unavailable: no hold (the server still decides; worst case one refused change).
  }
}

export function endSignInHold(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}

export function isSignInHeld(): boolean {
  return holdUntil() > Date.now();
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

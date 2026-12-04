"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * The visitor's chosen delivery area: only the zone's slug (e.g. "kilimani"),
 * kept in this browser's localStorage so the header and the hero agree and
 * the choice survives a refresh.
 *
 * It is a display preference, not an order detail: the fee, mode and arrival
 * time shown for it always come from the delivery-zones API, and the real
 * address and fee are decided at checkout from the confirmed map pin (A-12).
 * Storage can be unavailable (private mode, blocked): every access is guarded
 * and the picker then simply forgets the choice on reload.
 */

const STORAGE_KEY = "sokofresh:delivery-area";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const listeners = new Set<() => void>();
let memoryValue: string | null = null;

function read(): string | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && value.length <= 80 /* the backend slug length */ && SLUG.test(value) ? value : null;
  } catch {
    return memoryValue;
  }
}

function write(slug: string | null): void {
  memoryValue = slug;
  try {
    if (slug) window.localStorage.setItem(STORAGE_KEY, slug);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: keep the in-memory value for this page view.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** [selected slug or null, setter]. On the server and before hydration the value is null. */
export function useDeliveryArea(): [string | null, (slug: string | null) => void] {
  const slug = useSyncExternalStore(subscribe, read, () => null);
  const set = useCallback((next: string | null) => write(next), []);
  return [slug, set];
}

/** For tests only. */
export const __deliveryAreaStorageKey = STORAGE_KEY;
export function __resetDeliveryAreaForTests(): void {
  memoryValue = null;
}

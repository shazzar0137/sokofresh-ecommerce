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
 *
 * Phase 5 (F-6): once the visitor has a basket, the basket's zone on the server
 * is the source of truth for the delivery fee. A choice made in the picker is
 * marked "pending" until basket-zone-sync.ts has sent it to the basket; a zone
 * that arrives from the server (e.g. after signing in on another device) is
 * adopted here without being sent back.
 * Storage can be unavailable (private mode, blocked): every access is guarded
 * and the picker then simply forgets the choice on reload.
 */

const STORAGE_KEY = "sokofresh:delivery-area";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const listeners = new Set<() => void>();
let memoryValue: string | null = null;
/** True after the visitor picks an area, until the basket has been told. */
let choicePending = false;
/** Counts the visitor's choices, so a reply for an older choice cannot clear a newer one (review ARC-7). */
let choiceVersion = 0;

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

/** Calls `callback` when another tab changes the area (review ARC-2). Returns an unsubscribe function. */
export function onAreaChangedInOtherTab(callback: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/** [selected slug or null, setter for the visitor's own choice]. On the server and before hydration the value is null. */
export function useDeliveryArea(): [string | null, (slug: string | null) => void] {
  const slug = useSyncExternalStore(subscribe, read, () => null);
  const set = useCallback((next: string | null) => {
    choicePending = true;
    choiceVersion += 1;
    write(next);
  }, []);
  return [slug, set];
}

/** The visitor picked an area that the basket has not been told about yet. */
export function isAreaChoicePending(): boolean {
  return choicePending;
}

/** The current choice's number (see choiceVersion). */
export function areaChoiceVersion(): number {
  return choiceVersion;
}

/** Marks the choice as sent; with a version, only if no newer choice was made since. */
export function markAreaChoiceSynced(version?: number): void {
  if (version === undefined || version === choiceVersion) choicePending = false;
}

/** Takes the basket's zone from the server (not a new choice: nothing is sent back). */
export function adoptDeliveryArea(slug: string | null): void {
  if (slug !== null && (slug.length > 80 || !SLUG.test(slug))) return;
  write(slug);
}

/** For tests only. */
export const __deliveryAreaStorageKey = STORAGE_KEY;
export function __resetDeliveryAreaForTests(): void {
  memoryValue = null;
  choicePending = false;
  choiceVersion = 0;
}

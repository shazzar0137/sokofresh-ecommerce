"use client";

import { useSyncExternalStore } from "react";

import type { components } from "@/api/schema";

type Warning = components["schemas"]["BasketWarning"];

/**
 * The "baskets combined" result after signing in (D-064, F-30). The backend
 * sends it once, on the first basket answer after sign-in, so the frontend
 * keeps it for this tab (sessionStorage: counts and item slugs only, no
 * personal data) until the customer dismisses it. Reviews ARC-4, API-1/2, UX-8.
 *
 * The sign-in page also leaves a "just signed in" flag, so the page the
 * customer lands on can say so (the sign-in page itself is left with a full
 * page load, review SEC-3).
 */

const MERGE_KEY = "sokofresh:basket-merged";
const SIGNED_IN_KEY = "sokofresh:just-signed-in";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Warning | null } = { raw: null, value: null };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function read(): Warning | null {
  const raw = storage()?.getItem(MERGE_KEY) ?? null;
  if (raw === cache.raw) return cache.value;
  let value: Warning | null = null;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && (parsed as Warning).code === "basket_merged") value = parsed as Warning;
  } catch {
    value = null;
  }
  cache = { raw, value };
  return value;
}

function emit() {
  for (const listener of listeners) listener();
}

export function rememberMerge(warning: Warning): void {
  try {
    storage()?.setItem(MERGE_KEY, JSON.stringify(warning));
  } catch {
    // Storage full or blocked: the notice is still announced once.
  }
  emit();
}

export function dismissMerge(): void {
  try {
    storage()?.removeItem(MERGE_KEY);
  } catch {
    // ignore
  }
  emit();
}

/** The kept result, outside React. */
export function rememberedMerge(): Warning | null {
  return read();
}

export function useRememberedMerge(): Warning | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => null,
  );
}

export function markJustSignedIn(): void {
  try {
    storage()?.setItem(SIGNED_IN_KEY, "1");
  } catch {
    // ignore
  }
}

/** True once after signing in (the flag is removed when read). */
export function takeJustSignedIn(): boolean {
  try {
    const s = storage();
    if (s?.getItem(SIGNED_IN_KEY) !== "1") return false;
    s.removeItem(SIGNED_IN_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The customer's sentence(s) for a merge result, or null when nothing needs saying. */
export function mergeSummary(warning: Warning): string | null {
  const moved = (warning.lines_added ?? 0) + (warning.lines_combined ?? 0);
  const parts: string[] = [];
  // Counted in different items (basket lines), not in units like the header's
  // "Basket, N items" (integration review UI-7).
  if (moved > 0) parts.push(`We added ${moved} different ${moved === 1 ? "item" : "items"} from before you signed in to your account's basket.`);
  if ((warning.quantity_capped ?? 0) > 0) parts.push("Some quantities were lowered to what is available (and at most 99 of each item).");
  const notMerged = warning.lines_not_merged ?? 0;
  if (notMerged > 0) {
    // Real names from the API (contract v0.3.3, Stage A FE-3).
    const names = (warning.items_not_merged ?? []).map((item) => item.name_en);
    // No single reason: an item is left out when it is out of stock or when the
    // basket would pass 50 different items (backend re-review SB-3).
    parts.push(
      `${notMerged} different ${notMerged === 1 ? "item" : "items"} from before you signed in could not be added (not in stock, or the basket's limit of 50 different items)${names.length ? `: ${names.join(", ")}` : ""}.`,
    );
  }
  return parts.length ? parts.join(" ") : null;
}

/** For tests only. */
export function __resetMergeNoticeForTests(): void {
  try {
    storage()?.removeItem(MERGE_KEY);
    storage()?.removeItem(SIGNED_IN_KEY);
  } catch {
    // ignore
  }
  cache = { raw: null, value: null };
}

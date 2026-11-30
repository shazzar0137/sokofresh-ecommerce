import "server-only";

import { connection } from "next/server";

import { ApiError } from "@/api/errors";
import { currentMediaOrigins } from "@/config/media-origins";
import type { MapOptions } from "@/features/catalogue/mappers";

import type { FetchResult } from "./catalogue-api";

export type LoadResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/**
 * Runs a catalogue fetch at request time and gives back data or an ApiError,
 * so one unavailable section (e.g. Django restarting: 503 with Retry-After,
 * F-20) shows its own error message instead of breaking the whole page.
 *
 * `connection()` keeps these calls out of the build: without it Next.js would
 * try to prerender catalogue sections by calling Django during `next build`.
 * The 30-second cache in catalogue-api.ts still applies to each call.
 */
export async function load<T>(fetcher: () => Promise<FetchResult<T>>): Promise<LoadResult<T>> {
  await connection();
  let result: FetchResult<T>;
  try {
    result = await fetcher();
  } catch {
    // Not expected (fetchers return failures as values), but never break the page.
    result = { ok: false, error: { status: 0, code: "network_error", title: "Unexpected error", detail: "The catalogue could not be loaded." } };
  }
  if (result.ok) return result;
  // Status and code only: no URLs with search terms, no response bodies.
  console.error(`[catalogue] request failed: ${result.error.status} ${result.error.code}`);
  return { ok: false, error: new ApiError(result.error) };
}

/** Mapper options for the running server: allowed image origins, and a log line for each dropped item. */
export function serverMapOptions(): MapOptions {
  return {
    allowedImageOrigins: currentMediaOrigins(),
    onDrop: (kind, slug, reason) => console.warn(`[catalogue] ${kind} "${slug}" not shown: ${reason}`),
  };
}

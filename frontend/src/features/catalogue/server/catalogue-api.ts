import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { unwrap } from "@/api/client";
import { ApiError, type ApiErrorCode } from "@/api/errors";
import { createServerApiClient } from "@/api/server-client";
import type { components, operations } from "@/api/schema";

/**
 * Public catalogue reads for Server Components (ADR-0011: public pages are
 * server-rendered; personal data is fetched in the browser).
 *
 * Each function is a Next.js cache function (`"use cache"`): its result is
 * kept for 30 seconds and shared by all visitors, as the backend asked
 * (CONTRACTS.md F-9, KI-022), so many visitors cause few Django calls.
 * The arguments are part of the cache key.
 *
 * Errors: a value thrown out of a cache function reaches the caller as a
 * plain Error (Next.js re-creates it; status and code are lost, and in
 * production the message may be hidden). So each function returns a result
 * object instead, and a failure is kept for about a second only, so the next
 * visitor tries Django again rather than getting a cached error.
 *
 * Only public, cookie-free endpoints belong here: the server client never
 * forwards the visitor's cookies.
 */

export type ProductListQuery = NonNullable<operations["products_list"]["parameters"]["query"]>;
export type MealKitListQuery = NonNullable<operations["meal_kits_list"]["parameters"]["query"]>;

/** A plain, serialisable copy of an ApiError (safe to cache). */
export interface FetchFailure {
  status: number;
  code: ApiErrorCode;
  title: string;
  detail: string;
  retryAfterSeconds?: number;
}
export type FetchResult<T> = { ok: true; data: T } | { ok: false; error: FetchFailure };

async function settle<T>(request: () => Promise<T>): Promise<FetchResult<T>> {
  try {
    return { ok: true, data: await request() };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        error: {
          status: error.status,
          code: error.code,
          title: error.title,
          detail: error.detail,
          ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
        },
      };
    }
    return { ok: false, error: { status: 0, code: "network_error", title: "Unexpected error", detail: "The request failed." } };
  }
}

export type ProductPage = components["schemas"]["PaginatedProductSummaryList"];
export type MealKitPage = components["schemas"]["PaginatedMealKitList"];

export async function fetchProducts(query: ProductListQuery): Promise<FetchResult<ProductPage>> {
  "use cache";
  cacheTag("catalogue", "products");
  const result = await settle(() => unwrap(createServerApiClient().GET("/api/v1/products", { params: { query } })));
  // Success: shared for 30 s (F-9). Failure: about a second, so the next request retries.
  if (result.ok) cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  else cacheLife({ stale: 0, revalidate: 1, expire: 1 });
  return result;
}

export type ProductDetail = components["schemas"]["ProductDetail"];

/** One product for its page (D-084). Hidden or unknown slugs give 404 (kept a second, like any failure). */
export async function fetchProduct(slug: string): Promise<FetchResult<ProductDetail>> {
  "use cache";
  cacheTag("catalogue", "products", `product:${slug}`);
  const result = await settle(() => unwrap(createServerApiClient().GET("/api/v1/products/{slug}", { params: { path: { slug } } })));
  if (result.ok) cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  else cacheLife({ stale: 0, revalidate: 1, expire: 1 });
  return result;
}

export async function fetchCategories(): Promise<FetchResult<components["schemas"]["Category"][]>> {
  "use cache";
  cacheTag("catalogue", "categories");
  const result = await settle(() => unwrap(createServerApiClient().GET("/api/v1/categories")));
  // Success: shared for 30 s (F-9). Failure: about a second, so the next request retries.
  if (result.ok) cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  else cacheLife({ stale: 0, revalidate: 1, expire: 1 });
  return result;
}

export async function fetchMealKits(query: MealKitListQuery): Promise<FetchResult<MealKitPage>> {
  "use cache";
  cacheTag("catalogue", "meal-kits");
  const result = await settle(() => unwrap(createServerApiClient().GET("/api/v1/meal-kits", { params: { query } })));
  // Success: shared for 30 s (F-9). Failure: about a second, so the next request retries.
  if (result.ok) cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  else cacheLife({ stale: 0, revalidate: 1, expire: 1 });
  return result;
}

export async function fetchDeliveryZones(): Promise<FetchResult<components["schemas"]["DeliveryZone"][]>> {
  "use cache";
  cacheTag("catalogue", "delivery-zones");
  const result = await settle(() => unwrap(createServerApiClient().GET("/api/v1/delivery-zones")));
  // Success: shared for 30 s (F-9). Failure: about a second, so the next request retries.
  if (result.ok) cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  else cacheLife({ stale: 0, revalidate: 1, expire: 1 });
  return result;
}

export async function fetchStoreSettings(): Promise<FetchResult<components["schemas"]["StoreSettings"]>> {
  "use cache";
  cacheTag("catalogue", "store-settings");
  const result = await settle(() => unwrap(createServerApiClient().GET("/api/v1/store-settings")));
  // Success: shared for 30 s (F-9). Failure: about a second, so the next request retries.
  if (result.ok) cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  else cacheLife({ stale: 0, revalidate: 1, expire: 1 });
  return result;
}

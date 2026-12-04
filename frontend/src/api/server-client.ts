import "server-only";

import { resolveBackendOrigin } from "@/config/backend-origin";

import { createApiClient } from "./client";

/** Sent on every server-to-server call when STOREFRONT_SERVER_KEY is set (D-061). */
export const STOREFRONT_KEY_HEADER = "X-SokoFresh-Storefront-Key";

/**
 * API client for Server Components and route handlers. It calls Django
 * directly (no browser, no rewrite), so it needs the absolute backend origin.
 * It does not forward the visitor's cookies: use it only for public data
 * (catalogue, settings). Signed-in data is fetched from the browser.
 *
 * D-061 (KI-022, Phase 4 integration review ARC-1 / INT-2 / QA-1):
 * - `X-Forwarded-Proto: https`: the visitor's connection ends in TLS at the
 *   edge, and this call is a hop inside the private network, like the hosting
 *   proxy's own hop to Django. Without it, production Django redirects every
 *   server-rendered call to https and every page section fails.
 * - The storefront key gives these calls their own rate limit on Django, so
 *   visitors cannot use up the limit every visitor's pages depend on. It is a
 *   server-only secret (never `NEXT_PUBLIC_`); without it the calls still work
 *   but share the per-IP visitor limit.
 */
export function createServerApiClient() {
  const key = process.env.STOREFRONT_SERVER_KEY?.trim();
  return createApiClient({
    baseUrl: resolveBackendOrigin(process.env),
    csrf: false,
    headers: { "X-Forwarded-Proto": "https", ...(key ? { [STOREFRONT_KEY_HEADER]: key } : {}) },
  });
}

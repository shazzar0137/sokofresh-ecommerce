/**
 * Where product and meal-kit images may come from (CONTRACTS.md F-14).
 *
 * The API returns absolute image URLs. Next.js only optimises images from
 * addresses listed in `images.remotePatterns`, and an unknown address would
 * either break the image or, worse, let anyone who can edit an image URL make
 * our server fetch arbitrary addresses (SSRF). So the list is explicit:
 *
 * - `MEDIA_ORIGINS`: comma-separated origins, e.g. the object-storage address
 *   chosen for production (KI-023, not decided yet). Server-only setting.
 * - In development, Django serves uploads itself, so its local address is
 *   allowed too (Django builds the URL from the request host, which can be
 *   `localhost` or `127.0.0.1`).
 *
 * The catalogue mapper drops any image whose URL is not on this list, so the
 * card shows its coloured tile instead of a broken image.
 */

import { resolveBackendOrigin } from "./backend-origin";

type Env = Record<string, string | undefined>;

export class MediaOriginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaOriginError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseOrigin(raw: string, { allowLocalHttp }: { allowLocalHttp: boolean }): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MediaOriginError(`MEDIA_ORIGINS has an invalid URL: "${raw}"`);
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  // Plain http only for a local address, and only in development (review SEC-5).
  if (url.protocol !== "https:" && !(url.protocol === "http:" && allowLocalHttp && isLocal)) {
    throw new MediaOriginError(`MEDIA_ORIGINS entries must use https (got "${raw}").`);
  }
  if (url.username || url.password) throw new MediaOriginError("MEDIA_ORIGINS must not contain credentials.");
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw new MediaOriginError(`MEDIA_ORIGINS entries must be origins only, without a path (got "${raw}").`);
  }
  return url.origin;
}

/** Returns the allowed image origins, e.g. ["https://media.example.com"]. */
export function resolveMediaOrigins(env: Env, { isDev, backendOrigin }: { isDev: boolean; backendOrigin: string }): string[] {
  const origins = new Set<string>();
  for (const part of (env.MEDIA_ORIGINS ?? "").split(",")) {
    const raw = part.trim();
    if (raw) origins.add(parseOrigin(raw, { allowLocalHttp: isDev }));
  }
  if (isDev) {
    const backend = new URL(backendOrigin);
    origins.add(backend.origin);
    if (LOCAL_HOSTS.has(backend.hostname)) {
      for (const host of ["localhost", "127.0.0.1"]) origins.add(`${backend.protocol}//${host}${backend.port ? `:${backend.port}` : ""}`);
    }
  }
  return [...origins];
}

/** True when `url` is an absolute http(s) URL on one of `origins`. */
export function isAllowedImageUrl(url: string, origins: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.username || parsed.password) return false;
  return origins.includes(parsed.origin);
}

/** `images.remotePatterns` entries for next.config.ts. */
export function toRemotePatterns(origins: readonly string[]) {
  return origins.map((origin) => {
    const url = new URL(origin);
    return {
      protocol: url.protocol.replace(":", "") as "http" | "https",
      hostname: url.hostname,
      port: url.port,
      pathname: "/**",
    };
  });
}

/**
 * Origins for the running server (used by the catalogue mapper). Uses the
 * same "development" test as next.config.ts (NODE_ENV === "development"), so
 * the mapper and the image optimiser always agree (review SEC-5).
 */
export function currentMediaOrigins(): string[] {
  const isDev = process.env.NODE_ENV === "development";
  try {
    return resolveMediaOrigins(process.env, { isDev, backendOrigin: resolveBackendOrigin(process.env, { required: false }) });
  } catch {
    // next.config.ts validates the same values at start-up; never crash a page over it.
    return [];
  }
}

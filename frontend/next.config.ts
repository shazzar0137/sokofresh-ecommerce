import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";

import { resolveBackendOrigin } from "./src/config/backend-origin";
import { resolveMediaOrigins, toRemotePatterns } from "./src/config/media-origins";
import { buildSecurityHeaders } from "./src/config/security-headers";
import { resolveSiteUrl } from "./src/config/site-url";

const isDev = process.env.NODE_ENV === "development";

export default function config(phase: string): NextConfig {
  // Fails `next build` / `next start` early if BACKEND_ORIGIN is missing or malformed:
  // rewrites are baked into the build output, so a missing value would ship
  // localhost. The dev server and `next typegen` (which also loads the config in
  // the build phase) fall back to the local Django address.
  const isTypegen = process.argv.includes("typegen");
  const required = phase === PHASE_PRODUCTION_SERVER || (phase === PHASE_PRODUCTION_BUILD && !isTypegen);
  const backendOrigin = resolveBackendOrigin(process.env, { required });
  const isHttps = resolveSiteUrl(process.env, { required }).protocol === "https:";
  const mediaOrigins = resolveMediaOrigins(process.env, { isDev, backendOrigin });
  return buildNextConfig({ backendOrigin, isDev, isHttps, mediaOrigins });
}

/** Exported for tests (tests/unit/next-config.test.ts). */
export function buildNextConfig({
  backendOrigin,
  isDev,
  isHttps,
  mediaOrigins = [],
}: {
  backendOrigin: string;
  isDev: boolean;
  isHttps: boolean;
  /** Allowed image origins (src/config/media-origins.ts, CONTRACTS.md F-14). */
  mediaOrigins?: readonly string[];
}): NextConfig {
  return {
  // Next.js 16 defaults from create-next-app.
  cacheComponents: true,
  // Serve cached catalogue data until `expire` while it refreshes in the
  // background (stale-while-revalidate; review PERF-1, D-073).
  cacheHandlers: {
    default: require.resolve("./src/config/stale-while-revalidate-cache-handler.js"),
  },
  partialPrefetching: true,
  turbopack: {
    // MSW's browser module has no server build; see src/mocks/msw-browser-server-stub.ts.
    resolveAlias: {
      "msw/browser": { browser: "msw/browser", default: "./src/mocks/msw-browser-server-stub.ts" },
    },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },

  reactStrictMode: true,
  // Do not advertise the framework in an `X-Powered-By` header.
  poweredByHeader: false,

  images: {
    // AVIF first, WebP fallback: smallest files for mobile data (NFR-03).
    formats: ["image/avif", "image/webp"],
    qualities: [75],
    // Product images will come from Cloudflare R2; the host is added when the
    // bucket exists (ADR-0007). Until then no remote images are allowed.
    remotePatterns: toRemotePatterns(mediaOrigins),
    // No local images are optimised: without this, /_next/image?url=/api/v1/…
    // would make the server fetch any same-origin path through the rewrites
    // (review SEC-2). Add a pattern here if local images are ever needed.
    localPatterns: [],
    // Development only: Django serves uploads from a local address, which the
    // image optimiser refuses by default (SSRF protection). Never in production.
    dangerouslyAllowLocalIP: isDev,
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: buildSecurityHeaders({ isDev, isHttps }),
      },
      // Later rules override earlier ones for the same header: only the sign-in
      // page may load Cloudflare Turnstile (D-070, KI-015).
      {
        source: "/sign-in",
        headers: buildSecurityHeaders({ isDev, isHttps, allowTurnstile: true }),
      },
      // Only the checkout page may load Google Maps (ADR-0013; address step).
      {
        source: "/checkout",
        headers: buildSecurityHeaders({ isDev, isHttps, allowGoogleMaps: true }),
      },
    ];
  },

  // Same-origin API (ADR-0011 item 3): the browser calls the storefront's own
  // address and Next.js forwards to Django, so session and CSRF cookies stay
  // first-party and no CORS is needed. No trailing slashes (contract F-5).
  // /search?q=… (route inventory): results live on the shop page. A redirect
  // keeps the query string, so /search?q=nyanya → /shop?q=nyanya.
  async redirects() {
    return [{ source: "/search", destination: "/shop", permanent: false }];
  },

  async rewrites() {
    return {
      // Outside `next dev`, never serve the MSW worker even if the file exists
      // in public/ (review SEC-4): it is rewritten to a path that does not exist.
      beforeFiles: isDev ? [] : [{ source: "/mockServiceWorker.js", destination: "/__no-mock-worker" }],
      afterFiles: [
        { source: "/api/v1/:path*", destination: `${backendOrigin}/api/v1/:path*` },
        { source: "/_allauth/:path*", destination: `${backendOrigin}/_allauth/:path*` },
      ],
      fallback: [],
    };
  },
  };
}

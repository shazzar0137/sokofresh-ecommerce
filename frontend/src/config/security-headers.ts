/**
 * HTTP security headers for every storefront response.
 *
 * Content Security Policy (CSP) tells the browser which sources it may load
 * scripts, styles, images and connections from, limiting the damage of any
 * cross-site scripting (XSS) bug.
 *
 * Phase 3 choice (interim, see frontend/documentation/security/SECURITY.md):
 * a static CSP set in next.config, without per-request nonces. Nonces would
 * force every page to render on each request and disable static rendering,
 * CDN caching and partial prerendering, which conflicts with the LCP < 2.5 s
 * target on mobile networks (NFR-01). Without nonces, Next.js needs
 * `'unsafe-inline'` for its own inline bootstrap scripts. Every other
 * directive is strict. Revisit before launch (risk R-9): Next.js's
 * experimental Subresource Integrity option or nonces on dynamic pages only.
 *
 * Phase 6 (ADR-0013, WS-4): Google Maps is allowed on the checkout page only
 * (`allowGoogleMaps`), with the hosts Google documents for the Maps JavaScript
 * API (https://developers.google.com/maps/documentation/javascript/content-security-policy),
 * written with https:// so plain-http copies are refused. Google's sample also
 * lists 'unsafe-eval'; it is left out here (the page does not say it is needed)
 * and must be confirmed with a real key before launch. It never loads on the
 * home page or catalogue. Links to /checkout are full page loads, like
 * /sign-in, because the browser keeps the CSP of the page it first loaded.
 *
 * Phase 5 (D-070, KI-015): Cloudflare Turnstile is allowed on the sign-in page
 * only, with exactly the two entries Cloudflare documents
 * (https://developers.cloudflare.com/turnstile/reference/content-security-policy/):
 * `script-src` and `frame-src` https://challenges.cloudflare.com. No wildcard,
 * nothing else widened. Because the browser keeps the CSP of the page it first
 * loaded, links to /sign-in are plain links (a full page load), not
 * client-side navigation.
 */

export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** Google Maps Platform hosts per directive (checkout page only). */
export const GOOGLE_MAPS_SOURCES = {
  "script-src": ["https://*.googleapis.com", "https://*.gstatic.com", "https://*.google.com", "https://*.ggpht.com", "https://*.googleusercontent.com", "blob:"],
  "img-src": ["https://*.googleapis.com", "https://*.gstatic.com", "https://*.google.com", "https://*.googleusercontent.com"],
  "connect-src": ["https://*.googleapis.com", "https://*.google.com", "https://*.gstatic.com", "data:", "blob:"],
  "font-src": ["https://fonts.gstatic.com"],
  "style-src": ["https://fonts.googleapis.com"],
  "worker-src": ["blob:"],
  "frame-src": ["https://*.google.com"],
} as const;

export interface SecurityHeaderOptions {
  /** `next dev`: React needs `eval` for its debugging tools. */
  isDev: boolean;
  /** The site is served over HTTPS (enables HSTS and upgrade-insecure-requests). */
  isHttps: boolean;
  /** The sign-in page: allow the Turnstile widget (script and frame from Cloudflare). */
  allowTurnstile?: boolean;
  /** The checkout page: allow Google Maps (address search and the pin map). */
  allowGoogleMaps?: boolean;
}

export interface Header {
  key: string;
  value: string;
}

export function buildContentSecurityPolicy({ isDev, isHttps, allowTurnstile = false, allowGoogleMaps = false }: SecurityHeaderOptions): string {
  const turnstile = allowTurnstile ? [TURNSTILE_ORIGIN] : [];
  const maps = (name: keyof typeof GOOGLE_MAPS_SOURCES): string[] => (allowGoogleMaps ? [...GOOGLE_MAPS_SOURCES[name]] : []);
  const frames = [...turnstile, ...maps("frame-src")];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : []), ...turnstile, ...maps("script-src")],
    // Blocks inline event handlers such as <img onerror="…">, even though
    // 'unsafe-inline' allows inline <script> elements (review SEC-2).
    "script-src-attr": ["'none'"],
    "style-src": ["'self'", "'unsafe-inline'", ...maps("style-src")],
    "img-src": ["'self'", "data:", "blob:", ...maps("img-src")],
    "font-src": ["'self'", ...maps("font-src")],
    // API calls are same-origin (Next.js rewrites to Django).
    "connect-src": ["'self'", ...(isDev ? ["ws:"] : []), ...maps("connect-src")],
    "worker-src": ["'self'", ...maps("worker-src")],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "frame-src": frames.length > 0 ? frames : ["'none'"],
  };

  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (isHttps) {
    parts.push("upgrade-insecure-requests");
  }
  return parts.join("; ");
}

export function buildSecurityHeaders(options: SecurityHeaderOptions): Header[] {
  const headers: Header[] = [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Geolocation stays available to our own pages for the future address picker.
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];

  if (options.isHttps) {
    // One year. Not preloaded: preloading is hard to undo and needs the final domain.
    headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
  }

  return headers;
}

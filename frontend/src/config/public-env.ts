/**
 * Values safe to use in the browser. Anything starting with NEXT_PUBLIC_ is
 * copied into the JavaScript sent to every visitor, so it must never hold a
 * secret. Server-only settings live in backend-origin.ts.
 *
 * Next.js replaces `process.env.NEXT_PUBLIC_…` with literal values at build
 * time, which is why each one is read by its full name here.
 */

import { DEFAULT_DEV_SITE_URL } from "./site-url";

/** Validated at build time in next.config.ts (site-url.ts); here only read. */
export const siteUrl: string = process.env.NEXT_PUBLIC_SITE_URL ?? DEFAULT_DEV_SITE_URL;

/**
 * MSW mock data is for development only (ADR-0009): production builds can
 * never switch it on, whatever the environment variable says.
 */
export const isApiMockingEnabled: boolean =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_API_MOCKING === "enabled";

/** The internal design-system preview page (/design-system). Off in production unless explicitly enabled. */
export const isDesignSystemPageEnabled: boolean =
  process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SHOW_DESIGN_SYSTEM === "true";

/** Cloudflare's published "always passes" test site key (development and CI only). */
export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";

/**
 * Cloudflare Turnstile site key for the sign-in bot check (ADR-0011 item 8).
 * A site key is public by design (it is in every page that shows the widget);
 * the secret key stays on the backend. Outside production builds the test key
 * is the default; a production build without a key shows "sign-in unavailable"
 * instead of a widget that can never pass.
 */
export const turnstileSiteKey: string =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || (process.env.NODE_ENV !== "production" ? TURNSTILE_TEST_SITE_KEY : "");

/**
 * Development placeholders the owner approved (one sample testimonial, D-6).
 * Off in production builds: it must be deleted before launch, and the
 * production-build check fails if it appears.
 */
export const isPlaceholderContentEnabled: boolean = process.env.NODE_ENV !== "production";

/**
 * Address of the privacy policy linked from the sign-in privacy notice (D-080).
 * The policy does not exist yet (required before go-live with ODPC registration);
 * while unset, the notice names the policy without linking to a missing page.
 * Only same-site paths ("/privacy") or https addresses are accepted.
 */
export const privacyPolicyUrl: string | null = (() => {
  const value = process.env.NEXT_PUBLIC_PRIVACY_POLICY_URL?.trim();
  if (!value) return null;
  // "/\\host" is read by browsers like "//host" (re-review SAF-7).
  if (value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")) return value;
  return value.startsWith("https://") ? value : null;
})();

/**
 * Google Maps browser key (ADR-0013), used only on the checkout address step.
 * A browser key is public by design: Google restricts it to our web addresses
 * and to the Maps JavaScript and Places APIs (plan Appendix A). The server key
 * (Geocoding, Routes) belongs only to Django and never appears here. Empty →
 * the address step says new addresses can't be added right now.
 */
export const googleMapsApiKey: string = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() ?? "";

/**
 * Google Maps map ID (needed for the draggable Advanced Marker pin). Google's
 * DEMO_MAP_ID works for development; production sets its own map ID.
 */
export const googleMapsMapId: string = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID?.trim() || "DEMO_MAP_ID";

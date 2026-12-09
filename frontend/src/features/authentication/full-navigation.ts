/**
 * Leaves the sign-in page with a full page load (not client-side navigation),
 * so the next page gets its own Content-Security-Policy instead of keeping the
 * sign-in page's (which allows Cloudflare Turnstile; review SEC-3, D-070). It
 * also loads everything fresh for the signed-in customer. Kept in its own
 * module so tests can replace it (jsdom cannot navigate).
 */
export function navigateFully(path: string): void {
  window.location.assign(path);
}

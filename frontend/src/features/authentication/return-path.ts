/**
 * Where to send the customer after signing in ("go back to where you were").
 *
 * The path arrives in the address (`/sign-in?next=/basket`), so anyone can put
 * anything there. Only a path on this site is accepted; everything else falls
 * back to the home page. This prevents an "open redirect", where a link to our
 * sign-in page would send customers on to another website.
 */

export const DEFAULT_RETURN_PATH = "/";
const MAX_LENGTH = 512;
/** Never return to the sign-in page itself, or to API paths that are not pages. */
const BLOCKED_PATHS = ["/sign-in", "/api", "/_allauth", "/_next"];

export function safeReturnPath(raw: string | null | undefined): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LENGTH) return DEFAULT_RETURN_PATH;
  // Must start with exactly one "/": "//evil.example" and "/\evil.example" are other sites to browsers.
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return DEFAULT_RETURN_PATH;
  // Control characters (tabs, new lines) are stripped by browsers and can hide a second "/".
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return DEFAULT_RETURN_PATH;
  let url: URL;
  try {
    url = new URL(raw, "https://sokofresh.invalid");
  } catch {
    return DEFAULT_RETURN_PATH;
  }
  if (url.origin !== "https://sokofresh.invalid") return DEFAULT_RETURN_PATH;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Check the result too: "." and ".." segments (also as %2e) are resolved by URL(),
  // so "/..//evil.example" becomes "//evil.example", another site (review SEC-1).
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return DEFAULT_RETURN_PATH;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname).toLowerCase(); // "/%73ign-in", "/SIGN-IN" (re-review RR-9)
  } catch {
    return DEFAULT_RETURN_PATH;
  }
  if (BLOCKED_PATHS.some((blocked) => decoded === blocked || decoded.startsWith(`${blocked}/`))) {
    return DEFAULT_RETURN_PATH;
  }
  return path;
}

/** The sign-in link for the page the customer is on now. */
export function signInHref(currentPath: string): string {
  const next = safeReturnPath(currentPath);
  return next === DEFAULT_RETURN_PATH ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`;
}

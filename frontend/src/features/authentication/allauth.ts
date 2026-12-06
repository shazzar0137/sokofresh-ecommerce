import { CSRF_HEADER_NAME, ensureCsrfToken } from "@/api/csrf";

/**
 * Phone + one-time-code sign-in through django-allauth headless (ADR-0011,
 * CONTRACTS.md "Sign-in flow, Phase 5").
 *
 * allauth is not in the generated OpenAPI file (arrangement S-0), so this
 * module follows the documented flow and the responses recorded from the
 * backend. allauth answers in its own format, not RFC 9457 problem details:
 *
 *   { "status": 200, "data": { "user": … }, "meta": { "is_authenticated": true } }
 *   { "status": 400, "errors": [{ "message", "code", "param"? }] }
 *
 * and uses 401 for normal states ("not signed in", "code sent"), so it gets its
 * own small parser here instead of going through api/errors.ts.
 *
 * Every write sends the CSRF token (F-6); allauth rotates it after sign-in, so
 * the token is read again for every request.
 */

export const ALLAUTH_BASE = "/_allauth/browser/v1";
export const TURNSTILE_HEADER = "X-Turnstile-Token";
export const AUTH_TIMEOUT_MS = 15_000;

/** What the signed-in session tells us. `display` is the backend's masked number (+2547*****111). */
export interface SessionUser {
  id: number;
  display: string;
}

export type AuthErrorCode =
  | "invalid_phone"
  | "turnstile_failed"
  | "too_many_requests"
  | "too_many_login_attempts"
  | "sms_unavailable"
  | "incorrect_code"
  | "code_expired"
  | "csrf_failed"
  | "network_error"
  | "timeout"
  | "unknown";

/** A sign-in step that did not succeed. Never shown raw: use `authMessageFor`. */
export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly status: number;
  /** The form field the error belongs to ("phone" or "code"), when allauth says so. */
  readonly param: string | undefined;
  /** Seconds to wait, from `Retry-After` (429). */
  readonly retryAfterSeconds: number | undefined;

  constructor(init: { code: AuthErrorCode; status: number; param?: string; retryAfterSeconds?: number }) {
    super(init.code);
    this.name = "AuthError";
    this.code = init.code;
    this.status = init.status;
    this.param = init.param;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

const KNOWN_CODES = new Set<AuthErrorCode>([
  "invalid_phone",
  "turnstile_failed",
  "too_many_requests",
  "too_many_login_attempts",
  "sms_unavailable",
  "incorrect_code",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : undefined;
}

/** Reads `meta.is_authenticated` and `data.user` from an allauth body; untrusted input. */
export function parseSession(body: unknown): SessionUser | null {
  if (!isRecord(body) || !isRecord(body.meta) || body.meta.is_authenticated !== true) return null;
  const user = isRecord(body.data) ? body.data.user : undefined;
  if (!isRecord(user) || typeof user.id !== "number") return null;
  return { id: user.id, display: typeof user.display === "string" ? user.display : "" };
}

/** True when the body lists a pending `login_by_code` flow: "the code was sent". */
export function isCodePending(body: unknown): boolean {
  if (!isRecord(body) || !isRecord(body.data) || !Array.isArray(body.data.flows)) return false;
  return body.data.flows.some((flow) => isRecord(flow) && flow.id === "login_by_code" && flow.is_pending === true);
}

/** Turns an allauth error answer into an AuthError (first error wins). */
export function authErrorFrom(status: number, body: unknown, retryAfter: string | null): AuthError {
  const retryAfterSeconds = parseRetryAfter(retryAfter);
  const first = isRecord(body) && Array.isArray(body.errors) && isRecord(body.errors[0]) ? body.errors[0] : null;
  const rawCode = first && typeof first.code === "string" ? first.code : "";
  const param = first && typeof first.param === "string" ? first.param : undefined;
  if (KNOWN_CODES.has(rawCode as AuthErrorCode)) {
    return new AuthError({ code: rawCode as AuthErrorCode, status, param, retryAfterSeconds });
  }
  // allauth answers a code confirmation with a bare 409 when no code is pending
  // any more: it expired (5 minutes), was used, or had 3 wrong tries.
  if (status === 409) return new AuthError({ code: "code_expired", status });
  if (status === 403) return new AuthError({ code: "csrf_failed", status });
  if (status === 429) return new AuthError({ code: "too_many_requests", status, retryAfterSeconds });
  if (status === 503) return new AuthError({ code: "sms_unavailable", status, retryAfterSeconds });
  return new AuthError({ code: "unknown", status, param, retryAfterSeconds });
}

/** Customer wording for every sign-in error. */
export function authMessageFor(error: unknown): string {
  const code = error instanceof AuthError ? error.code : "unknown";
  switch (code) {
    case "invalid_phone":
      return "Enter a Kenyan mobile number, for example 0712 345 678.";
    case "turnstile_failed":
      return "We couldn't confirm you're not a robot. Please complete the check again.";
    case "too_many_requests":
    case "too_many_login_attempts":
      return "Too many codes have been requested for this number or from this connection. Please wait and try again.";
    case "sms_unavailable":
      return "We can't send codes right now. Please try again later.";
    case "incorrect_code":
      return "That code isn't right. Check the SMS and try again.";
    case "code_expired":
      return "That code has expired or was used too many times. Send a new code.";
    case "csrf_failed":
      return "Your session needs refreshing. Please reload the page and try again.";
    case "network_error":
      return "We couldn't reach SokoFresh. Check your connection and try again.";
    case "timeout":
      return "This is taking too long. Check your connection and try again.";
    default:
      return "Something went wrong. Please try again.";
  }
}

interface AllauthResponse {
  status: number;
  body: unknown;
  retryAfter: string | null;
}

async function call(
  path: string,
  init: { method: "GET" | "POST" | "DELETE"; json?: unknown; headers?: Record<string, string> },
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<AllauthResponse> {
  const headers: Record<string, string> = { Accept: "application/json", ...init.headers };
  if (init.method !== "GET") {
    const token = await ensureCsrfToken(fetchImpl);
    if (token) headers[CSRF_HEADER_NAME] = token;
  }
  if (init.json !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  const timeout = AbortSignal.timeout(AUTH_TIMEOUT_MS);
  try {
    response = await fetchImpl(new URL(`${ALLAUTH_BASE}${path}`, document.baseURI).toString(), {
      method: init.method,
      credentials: "same-origin",
      headers,
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
      signal: timeout,
    });
  } catch {
    throw new AuthError({ code: timeout.aborted ? "timeout" : "network_error", status: 0 });
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null; // e.g. a proxy's HTML error page: handled by status below
  }
  return { status: response.status, body, retryAfter: response.headers.get("Retry-After") };
}

/** The current session: the signed-in customer, or null when signed out (401 is normal). */
export async function getSession(fetchImpl?: typeof fetch): Promise<SessionUser | null> {
  const { status, body, retryAfter } = await call("/auth/session", { method: "GET" }, fetchImpl);
  if (status === 200) return parseSession(body);
  if (status === 401 || status === 410) return null;
  throw authErrorFrom(status, body, retryAfter);
}

/**
 * Step 1: ask for a code. `phone` must already be E.164 (+2547…). Resolves when
 * the code was sent; the same answer comes for every valid number (no
 * account enumeration), so nothing here says whether an account exists.
 */
export async function requestCode(phone: string, turnstileToken: string, fetchImpl?: typeof fetch): Promise<void> {
  const { status, body, retryAfter } = await call(
    "/auth/code/request",
    { method: "POST", json: { phone }, headers: { [TURNSTILE_HEADER]: turnstileToken } },
    fetchImpl,
  );
  if (status === 401 && isCodePending(body)) return;
  throw authErrorFrom(status, body, retryAfter);
}

/** Step 2: confirm the code. Resolves with the signed-in customer. */
export async function confirmCode(code: string, fetchImpl?: typeof fetch): Promise<SessionUser> {
  const { status, body, retryAfter } = await call("/auth/code/confirm", { method: "POST", json: { code } }, fetchImpl);
  const user = status === 200 ? parseSession(body) : null;
  if (user) return user;
  throw authErrorFrom(status, body, retryAfter);
}

/** Sign out. allauth answers 401 ("now signed out"); the saved basket stays on the server. */
export async function signOut(fetchImpl?: typeof fetch): Promise<void> {
  const { status, body, retryAfter } = await call("/auth/session", { method: "DELETE" }, fetchImpl);
  if (status === 401 || status === 200) return;
  throw authErrorFrom(status, body, retryAfter);
}

import type { components } from "./schema";

/**
 * Error handling for the SokoFresh API.
 *
 * The backend returns RFC 9457 "problem details" for every error, with a stable
 * machine-readable `code` (contract point F-1). Code should switch on `code`,
 * never on `title` or `detail`, whose wording may change.
 *
 * Types come from the generated contract (schema.d.ts); nothing here is
 * hand-copied from the backend.
 */

export type ProblemDetail = components["schemas"]["ProblemDetail"];
export type ProblemCode = ProblemDetail["code"];
export type FieldError = components["schemas"]["FieldError"];

/** Failures that happen before the API answers, or when its answer is unusable. */
export type ClientErrorCode = "network_error" | "timeout" | "invalid_response";
export type ApiErrorCode = ProblemCode | ClientErrorCode;

/**
 * Friendly wording for every code. Typed as a complete Record: when the
 * backend adds a code to the contract and types are regenerated, this file
 * stops compiling until the new code has a message.
 */
const PAYMENT_PLACEHOLDER = "Please check your order.";

export const USER_MESSAGES: Record<ApiErrorCode, string> = {
  validation_error: "Some details need checking. Please correct the highlighted fields.",
  malformed_request: "Something went wrong sending your request. Please try again.",
  bad_request: "Something went wrong sending your request. Please try again.",
  not_authenticated: "Please sign in to continue.",
  authentication_failed: "We couldn't confirm who you are. Please sign in again.",
  permission_denied: "You don't have access to this.",
  csrf_failed: "Your session needs refreshing. Please reload the page and try again.",
  not_found: "We couldn't find that.",
  method_not_allowed: "Something went wrong. Please try again.",
  not_acceptable: "Something went wrong. Please try again.",
  unsupported_media_type: "Something went wrong. Please try again.",
  rate_limited: "Too many attempts. Please wait a moment and try again.",
  service_unavailable: "SokoFresh is briefly unavailable. Please try again in a few minutes.",
  server_error: "Something went wrong on our side. Please try again.",
  error: "Please try again in a moment.",
  // Basket codes (contract v0.3.x, F-25/F-26). The basket shows a more
  // specific message when the API sends `max_quantity` (basket-messages.ts).
  item_unavailable: "This item isn't on sale right now.",
  insufficient_stock: "We don't have that many in stock right now.",
  quantity_limit: "You've reached the most you can add of this item.",
  basket_full: "Your basket is full (50 different items). Remove one to add another.",
  // Checkout codes (contract v0.4.1): short fallbacks, kept brief for the first-view
  // JS budget. Reviewed by the Frontend (WS-4): checkout shows its own fuller
  // wording for each of these (components/checkout); these appear only elsewhere.
  not_implemented: "Something went wrong. Please try again.",
  address_limit: "You can save up to 20 addresses.",
  address_outside_zone: "This pin isn't in the area you chose.",
  geo_unavailable: "We couldn't check the map. Please try again in a moment.",
  basket_empty: "Your basket is empty.",
  idempotency_key_invalid: "Something went wrong sending your request. Please try again.",
  idempotency_key_reused: "Something went wrong sending your request. Please try again.",
  zone_unavailable: "We don't deliver there right now.",
  payment_timing_unavailable: "Please choose another payment option.",
  out_of_stock: "We don't have that many in stock right now.",
  slot_full: "Please choose another delivery slot.",
  slot_unavailable: "Please choose another delivery slot.",
  price_changed: "Prices changed. Please check the new total.",
  too_many_open_orders: "You have too many open orders right now.",
  // Contract v0.5.0 payment codes (501 until B1): one shared placeholder, kept
  // short for the first-view budget, for WS-4 (F1) to word.
  payment_not_expected: PAYMENT_PLACEHOLDER,
  order_already_paid: PAYMENT_PLACEHOLDER,
  payment_pending: PAYMENT_PLACEHOLDER,
  payment_attempts_exhausted: PAYMENT_PLACEHOLDER,
  mpesa_code_used: PAYMENT_PLACEHOLDER,
  network_error: "We couldn't reach SokoFresh. Check your connection and try again.",
  timeout: "This is taking too long. Check your connection and try again.",
  invalid_response: "Something went wrong on our side. Please try again.",
};

/**
 * Codes the server may legitimately send (the contract's enum): every code in
 * USER_MESSAGES except the client-only ones. A server body claiming "timeout"
 * must not make a 4xx look retryable. (One list, so the first-view bundle does
 * not carry the codes twice; USER_MESSAGES is complete at compile time.)
 */
const CLIENT_CODES: ReadonlySet<string> = new Set<ClientErrorCode>([
  "network_error",
  "timeout",
  "invalid_response",
]);

function isServerCode(code: string): code is ProblemCode {
  return Object.prototype.hasOwnProperty.call(USER_MESSAGES, code) && !CLIENT_CODES.has(code);
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly title: string;
  readonly detail: string;
  readonly fieldErrors: readonly FieldError[];
  /** Seconds to wait, from the `Retry-After` header on 429 responses. */
  readonly retryAfterSeconds: number | undefined;
  /** Basket `insufficient_stock` / `quantity_limit` only: the most the line can hold now (0 = sold out). */
  readonly maxQuantity: number | undefined;
  /** The problem body as received (untrusted): checkout reads `totals`, `lines` and `pin_county` from it with its own checks. */
  readonly problem: ProblemDetail | undefined;

  constructor(init: {
    status: number;
    code: ApiErrorCode;
    title: string;
    detail: string;
    fieldErrors?: readonly FieldError[];
    retryAfterSeconds?: number;
    maxQuantity?: number;
    problem?: ProblemDetail;
    cause?: unknown;
  }) {
    super(init.detail, { cause: init.cause });
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail;
    this.fieldErrors = init.fieldErrors ?? [];
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.maxQuantity = init.maxQuantity;
    this.problem = init.problem;
  }

  /** Whether trying the same request again might succeed. */
  get isRetryable(): boolean {
    return (
      this.code === "network_error" ||
      this.code === "timeout" ||
      this.status === 502 ||
      this.status === 503 ||
      this.status === 504
    );
  }

  /** Field-level messages keyed by dotted field path (null field → "_request"). */
  fieldMessages(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const fe of this.fieldErrors) {
      const key = fe.field ?? "_request";
      (out[key] ??= []).push(fe.message);
    }
    return out;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFieldError(value: unknown): value is FieldError {
  return (
    isRecord(value) &&
    (value.field === null || typeof value.field === "string") &&
    typeof value.code === "string" &&
    typeof value.message === "string"
  );
}

/** Runtime check: responses are untrusted input, even from our own API. */
export function isProblemDetail(value: unknown): value is ProblemDetail {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    typeof value.title === "string" &&
    typeof value.status === "number" &&
    typeof value.detail === "string" &&
    typeof value.code === "string" &&
    Array.isArray(value.errors) &&
    value.errors.every(isFieldError)
  );
}

/** `max_quantity` is untrusted input: only a whole number 0–99 is kept. */
function readMaxQuantity(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 99 ? value : undefined;
}

export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : undefined;
}

/**
 * Builds an ApiError from a failed response and its already-parsed body.
 * If the body is not valid problem details (for example an HTML 502 page from a
 * proxy), a generic error is produced. The raw body is never shown to users.
 */
export function apiErrorFromResponse(response: Response, body: unknown): ApiError {
  const retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));

  if (isProblemDetail(body)) {
    const code: ApiErrorCode = isServerCode(body.code) ? body.code : "error";
    return new ApiError({
      status: response.status,
      code,
      title: body.title,
      detail: body.detail,
      fieldErrors: body.errors,
      retryAfterSeconds,
      maxQuantity: readMaxQuantity(body.max_quantity),
      problem: body,
    });
  }

  // Not problem details (e.g. allauth's own format, or a proxy's HTML page):
  // choose the code from the status so a 401 does not read as "our fault".
  const fallbackCode: ApiErrorCode = fallbackCodeForStatus(response.status);

  return new ApiError({
    status: response.status,
    code: fallbackCode,
    title: response.statusText || "Request failed",
    detail: `The server answered with status ${response.status}.`,
    retryAfterSeconds,
  });
}

export function fallbackCodeForStatus(status: number): ApiErrorCode {
  if (status === 401) return "not_authenticated";
  if (status === 403) return "permission_denied";
  if (status === 404) return "not_found";
  if (status === 405) return "method_not_allowed";
  if (status === 415) return "unsupported_media_type";
  if (status === 422) return "validation_error";
  if (status === 429) return "rate_limited";
  if (status === 503) return "service_unavailable";
  if (status >= 500) return "server_error";
  if (status >= 400) return "bad_request";
  return "invalid_response"; // e.g. a 200 whose body could not be read
}

/** For any thrown value: a message that is safe and useful to show a customer. */
export function userMessageFor(error: unknown): string {
  if (error instanceof ApiError) return USER_MESSAGES[error.code];
  return USER_MESSAGES.error;
}

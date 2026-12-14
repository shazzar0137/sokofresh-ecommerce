import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  AuthError,
  authErrorFrom,
  authMessageFor,
  confirmCode,
  getSession,
  isCodePending,
  parseSession,
  requestCode,
  signOut,
} from "@/features/authentication/allauth";
import { MOCK_NUMBERS, MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { server } from "@/mocks/node";

import { setCsrfCookie } from "../support/render";

// Shapes recorded from the Phase 5 backend (allauth 65.23.0 headless), with the number masked.
const SIGNED_IN = {
  status: 200,
  data: { user: { id: 1, display: "+2547*****111", has_usable_password: false }, methods: [{ method: "code", at: 1 }] },
  meta: { is_authenticated: true },
};
const CODE_SENT = { status: 401, data: { flows: [{ id: "login" }, { id: "login_by_code", is_pending: true }] }, meta: { is_authenticated: false } };
const SIGNED_OUT = { status: 401, data: { flows: [{ id: "login" }, { id: "login_by_code" }] }, meta: { is_authenticated: false } };

describe("allauth response parsing (not RFC 9457)", () => {
  it("reads the signed-in customer with the masked number only", () => {
    expect(parseSession(SIGNED_IN)).toEqual({ id: 1, display: "+2547*****111" });
  });

  it("treats anything else as signed out", () => {
    expect(parseSession(SIGNED_OUT)).toBeNull();
    expect(parseSession({ meta: { is_authenticated: true }, data: {} })).toBeNull();
    expect(parseSession("<html>")).toBeNull();
    expect(parseSession(null)).toBeNull();
  });

  it("recognises 'code sent' only from a pending login_by_code flow", () => {
    expect(isCodePending(CODE_SENT)).toBe(true);
    expect(isCodePending(SIGNED_OUT)).toBe(false);
    expect(isCodePending({ data: { flows: "x" } })).toBe(false);
  });

  it.each([
    [400, { status: 400, errors: [{ message: "Incorrect code.", code: "incorrect_code", param: "code" }] }, null, "incorrect_code", "code"],
    [400, { status: 400, errors: [{ message: "Enter a mobile number, not a landline.", code: "invalid_phone", param: "phone" }] }, null, "invalid_phone", "phone"],
    [400, { status: 400, errors: [{ message: "…", code: "turnstile_failed" }] }, null, "turnstile_failed", undefined],
    [429, { status: 429, errors: [{ message: "…", code: "too_many_requests" }] }, "543", "too_many_requests", undefined],
    [503, { status: 503, errors: [{ message: "…", code: "sms_unavailable" }] }, null, "sms_unavailable", undefined],
    [409, { status: 409 }, null, "code_expired", undefined],
    [403, { type: "about:blank", code: "csrf_failed" }, null, "csrf_failed", undefined],
    [429, "<html>Too many</html>", "60", "too_many_requests", undefined],
    [502, null, null, "unknown", undefined],
    [400, { status: 400, errors: [{ message: "x", code: "something_new" }] }, null, "unknown", undefined],
  ])("maps %i %j to %s", (status, body, retryAfter, code, param) => {
    const error = authErrorFrom(status, body, retryAfter);
    expect(error.code).toBe(code);
    expect(error.param).toBe(param);
    if (retryAfter) expect(error.retryAfterSeconds).toBe(Number(retryAfter));
  });

  it("never shows the server's own text to the customer", () => {
    const error = authErrorFrom(400, { errors: [{ code: "something_new", message: "<b>internal detail</b>" }] }, null);
    expect(authMessageFor(error)).toBe("Something went wrong. Please try again.");
    expect(authMessageFor(new Error("x"))).toBe("Something went wrong. Please try again.");
  });
});

describe("allauth calls through the same-origin rewrite (MSW)", () => {
  beforeEach(setCsrfCookie);

  it("a write without a CSRF token is refused (the mock checks it like Django)", async () => {
    document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    server.use(http.get("*/_allauth/browser/v1/config", () => HttpResponse.json({})));
    await expect(requestCode("+254712000111", "t")).rejects.toMatchObject({ code: "csrf_failed" });
  });

  it("full flow: signed out → code sent → wrong code → signed in → signed out", async () => {
    expect(await getSession()).toBeNull();
    await requestCode("+254712000111", "token");
    await expect(confirmCode("000000")).rejects.toMatchObject({ code: "incorrect_code", param: "code" });
    expect(await confirmCode(MOCK_SMS_CODE)).toEqual({ id: 1, display: "+2547*****111" });
    expect(await getSession()).toEqual({ id: 1, display: "+2547*****111" });
    await signOut();
    expect(await getSession()).toBeNull();
  });

  it("sends the CSRF token and the Turnstile token as headers", async () => {
    let seen: Headers | null = null;
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/request", ({ request }) => {
        seen = request.headers;
        return HttpResponse.json(CODE_SENT, { status: 401 });
      }),
    );
    await requestCode("+254712000111", "tok-123");
    expect(seen!.get("X-Turnstile-Token")).toBe("tok-123");
    expect(seen!.get("X-CSRFToken")).toBeTruthy();
    expect(seen!.get("Content-Type")).toBe("application/json");
  });

  it("reports a refused Turnstile token, rate limits and SMS outages", async () => {
    await expect(requestCode("+254712000111", "fail")).rejects.toMatchObject({ code: "turnstile_failed" });
    await expect(requestCode(MOCK_NUMBERS.rateLimited, "t")).rejects.toMatchObject({ code: "too_many_requests", retryAfterSeconds: 540 });
    await expect(requestCode(MOCK_NUMBERS.smsUnavailable, "t")).rejects.toMatchObject({ code: "sms_unavailable" });
  });

  it("after three wrong codes the code is gone (409): ask for a new one", async () => {
    await requestCode("+254712000111", "t");
    for (let i = 0; i < 3; i += 1) await expect(confirmCode("000000")).rejects.toMatchObject({ code: "incorrect_code" });
    await expect(confirmCode(MOCK_SMS_CODE)).rejects.toMatchObject({ code: "code_expired" });
  });

  it("a network failure is an AuthError, not a crash", async () => {
    server.use(http.get("*/_allauth/browser/v1/auth/session", () => HttpResponse.error()));
    const error = await getSession().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).code).toBe("network_error");
  });

  it("an unexpected session status is an error, not 'signed out'", async () => {
    server.use(http.get("*/_allauth/browser/v1/auth/session", () => HttpResponse.json({}, { status: 500 })));
    await expect(getSession()).rejects.toBeInstanceOf(AuthError);
  });
});

import { describe, expect, it } from "vitest";

import { DEFAULT_RETURN_PATH, safeReturnPath, signInHref } from "@/features/authentication/return-path";

describe("safeReturnPath (no open redirect)", () => {
  it.each([
    ["/basket", "/basket"],
    ["/shop?q=nyanya&page=2", "/shop?q=nyanya&page=2"],
    ["/meal-kits#top", "/meal-kits#top"],
  ])("keeps a path on this site: %s", (input, expected) => {
    expect(safeReturnPath(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    "",
    "https://evil.example/",
    "http://evil.example",
    "//evil.example/basket",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "javascript:alert(1)",
    "basket",
    "/sign-in",
    "/sign-in?next=/basket",
    "/sign-in/",
    "/api/v1/basket",
    "/_allauth/browser/v1/auth/session",
    "/_next/static/x.js",
    `/${"a".repeat(600)}`,
    // Dot-segments that URL() resolves into "//host" (security review SEC-1).
    "/..//evil.example",
    "/.//evil.example",
    "/%2e%2e//evil.example/x?y#z",
    "/./%2e/..//evil.example",
    "/x/..//evil.example",
  ])("falls back to the home page for %j", (input) => {
    expect(safeReturnPath(input)).toBe(DEFAULT_RETURN_PATH);
  });

  it("still resolves harmless dot-segments to a page on this site", () => {
    expect(safeReturnPath("/shop/../basket")).toBe("/basket");
  });

  it("does not block pages that only start with the same letters", () => {
    expect(safeReturnPath("/sign-in-help")).toBe("/sign-in-help");
    expect(safeReturnPath("/apiary")).toBe("/apiary");
  });
});

describe("signInHref", () => {
  it("adds the current page as `next`, encoded", () => {
    expect(signInHref("/shop?q=nyanya")).toBe("/sign-in?next=%2Fshop%3Fq%3Dnyanya");
  });
  it("leaves `next` out for the home page and unsafe paths", () => {
    expect(signInHref("/")).toBe("/sign-in");
    expect(signInHref("//evil.example")).toBe("/sign-in");
  });
});

describe("re-review RR-9", () => {
  it.each(["/%73ign-in", "/SIGN-IN", "/Sign-In?next=/x", "/%5Fallauth/browser", "/API/v1/basket"])("never returns to %s", (raw) => {
    expect(safeReturnPath(raw)).toBe("/");
  });
  it("a badly encoded path is refused", () => {
    expect(safeReturnPath("/%E0%A4%A")).toBe("/");
  });
});


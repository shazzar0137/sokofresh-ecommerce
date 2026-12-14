import { afterEach, describe, expect, it, vi } from "vitest";

/** NEXT_PUBLIC_PRIVACY_POLICY_URL (Stage A FE-4, D-080): only safe addresses are linked. */
async function urlFor(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_PRIVACY_POLICY_URL", value as string);
  return (await import("@/config/public-env")).privacyPolicyUrl;
}

afterEach(() => vi.unstubAllEnvs());

describe("privacyPolicyUrl", () => {
  it("is empty until a policy exists", async () => {
    expect(await urlFor(undefined)).toBeNull();
    expect(await urlFor("  ")).toBeNull();
  });
  it("accepts a site path or an https address", async () => {
    expect(await urlFor("/privacy")).toBe("/privacy");
    expect(await urlFor("https://www.sokofresh.example/privacy")).toBe("https://www.sokofresh.example/privacy");
  });
  it.each(["/\\evil.example/x", "//evil.example/x", "http://example.com", "javascript:alert(1)", "privacy"])("refuses %s", async (value) => {
    expect(await urlFor(value)).toBeNull();
  });
});

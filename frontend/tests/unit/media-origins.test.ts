import { describe, expect, it } from "vitest";

import { isAllowedImageUrl, MediaOriginError, resolveMediaOrigins, toRemotePatterns } from "@/config/media-origins";

describe("resolveMediaOrigins (F-14)", () => {
  it("allows nothing by default in production", () => {
    expect(resolveMediaOrigins({}, { isDev: false, backendOrigin: "https://api.internal" })).toEqual([]);
  });

  it("reads MEDIA_ORIGINS as origins", () => {
    expect(
      resolveMediaOrigins({ MEDIA_ORIGINS: " https://media.example.com , https://cdn.example.com:8443 " }, { isDev: false, backendOrigin: "x:" }),
    ).toEqual(["https://media.example.com", "https://cdn.example.com:8443"]);
  });

  it("adds the local backend under both local names in development", () => {
    expect(resolveMediaOrigins({}, { isDev: true, backendOrigin: "http://127.0.0.1:8000" })).toEqual([
      "http://127.0.0.1:8000",
      "http://localhost:8000",
    ]);
  });

  it.each([
    ["http://media.example.com", /https/],
    ["https://media.example.com/media", /without a path/],
    ["https://u:p@media.example.com", /credentials/],
    ["not a url", /invalid URL/],
  ])("rejects %j", (value, message) => {
    expect(() => resolveMediaOrigins({ MEDIA_ORIGINS: value }, { isDev: false, backendOrigin: "https://x" })).toThrow(MediaOriginError);
    expect(() => resolveMediaOrigins({ MEDIA_ORIGINS: value }, { isDev: false, backendOrigin: "https://x" })).toThrow(message);
  });

  it("accepts plain http only for a local address, and only in development (SEC-5)", () => {
    expect(resolveMediaOrigins({ MEDIA_ORIGINS: "http://localhost:9000" }, { isDev: true, backendOrigin: "http://127.0.0.1:8000" })).toContain(
      "http://localhost:9000",
    );
    expect(() => resolveMediaOrigins({ MEDIA_ORIGINS: "http://localhost:9000" }, { isDev: false, backendOrigin: "https://x" })).toThrow(/https/);
  });
});

describe("isAllowedImageUrl", () => {
  const origins = ["https://media.example.com"];
  it.each([
    ["https://media.example.com/a.webp", true],
    ["https://media.example.com:443/a.webp", true],
    ["https://media.example.com.evil.test/a.webp", false],
    ["http://media.example.com/a.webp", false],
    ["https://other.example.com/a.webp", false],
    ["data:image/png;base64,AAAA", false],
    ["//media.example.com/a.webp", false],
  ])("%s → %s", (url, expected) => {
    expect(isAllowedImageUrl(url, origins)).toBe(expected);
  });
});

describe("toRemotePatterns", () => {
  it("builds next/image patterns", () => {
    expect(toRemotePatterns(["https://media.example.com", "http://localhost:8000"])).toEqual([
      { protocol: "https", hostname: "media.example.com", port: "", pathname: "/**" },
      { protocol: "http", hostname: "localhost", port: "8000", pathname: "/**" },
    ]);
  });
});

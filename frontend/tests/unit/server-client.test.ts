// @vitest-environment node
import { http, HttpResponse } from "msw/http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STOREFRONT_KEY_HEADER, createServerApiClient } from "@/api/server-client";
import { server } from "@/mocks/node";

describe("createServerApiClient", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("calls Django directly at BACKEND_ORIGIN, without a CSRF header", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BACKEND_ORIGIN", "http://backend.internal:8000");
    let seen: Request | undefined;
    server.use(
      http.get("http://backend.internal:8000/api/v1/health", ({ request }) => {
        seen = request;
        return HttpResponse.json({ status: "ok", database: "ok" });
      }),
    );
    const { data } = await createServerApiClient().GET("/api/v1/health");
    expect(data).toEqual({ status: "ok", database: "ok" });
    expect(seen?.headers.get("X-CSRFToken")).toBeNull();
  });

  it("marks the internal hop as https and sends the storefront key, so production Django answers (D-061)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BACKEND_ORIGIN", "http://backend.internal:8000");
    vi.stubEnv("STOREFRONT_SERVER_KEY", " server-key-0123456789abcdefghijklmnop ");
    let seen: Request | undefined;
    server.use(
      http.get("http://backend.internal:8000/api/v1/health", ({ request }) => {
        seen = request;
        return HttpResponse.json({ status: "ok", database: "ok" });
      }),
    );
    await createServerApiClient().GET("/api/v1/health");
    expect(seen?.headers.get("X-Forwarded-Proto")).toBe("https");
    expect(seen?.headers.get(STOREFRONT_KEY_HEADER)).toBe("server-key-0123456789abcdefghijklmnop");
    expect(seen?.headers.get("Cookie")).toBeNull();
  });

  it("sends no storefront key header when none is configured", async () => {
    vi.stubEnv("BACKEND_ORIGIN", "http://backend.internal:8000");
    vi.stubEnv("STOREFRONT_SERVER_KEY", "");
    let seen: Request | undefined;
    server.use(
      http.get("http://backend.internal:8000/api/v1/health", ({ request }) => {
        seen = request;
        return HttpResponse.json({ status: "ok", database: "ok" });
      }),
    );
    await createServerApiClient().GET("/api/v1/health");
    expect(seen?.headers.has(STOREFRONT_KEY_HEADER)).toBe(false);
    expect(seen?.headers.get("X-Forwarded-Proto")).toBe("https");
  });

  it("refuses to run in production without BACKEND_ORIGIN", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BACKEND_ORIGIN", "");
    expect(() => createServerApiClient()).toThrow(/BACKEND_ORIGIN/);
  });
});

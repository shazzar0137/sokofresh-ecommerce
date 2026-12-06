import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";

import { __resetBasketNoticeForTests } from "@/features/cart/basket-notice";
import { __resetMergeNoticeForTests } from "@/features/cart/merge-notice";
import { __resetDeliveryAreaForTests } from "@/features/delivery/delivery-area-store";
import { resetMockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { resetNavigation } from "./next-navigation";

// next/navigation hooks need the Next.js router; jsdom tests use a controllable stand-in.
vi.mock("next/navigation", async () => (await import("./next-navigation")).nextNavigationMock);

// Next.js cache functions ("use cache", cacheLife, cacheTag) and connection()
// only work inside a Next.js request. In tests the directive is an ordinary
// string, so the functions run normally; these make the helpers no-ops.
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => undefined),
}));

// Any request without a matching MSW handler fails the test: tests must never
// reach a real network or depend on a running backend.
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  cleanup();
  resetNavigation();
  // Basket and sign-in state live in the mock store (Phase 5): every test starts empty.
  resetMockStore();
  __resetBasketNoticeForTests();
  __resetMergeNoticeForTests();
  __resetDeliveryAreaForTests();
  if (typeof window !== "undefined") window.localStorage?.clear();
  // Clear cookies set by a test (browser-like environments only).
  if (typeof document === "undefined") return;
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
});
afterAll(() => server.close());

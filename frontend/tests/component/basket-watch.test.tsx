/**
 * Acceptance L-2: the add buttons watch the basket without reading it. They used to
 * do that with no read function, so development builds logged
 * "[["basket"]]: No queryFn was passed" on every render (99 times in one session).
 */
import { act } from "@testing-library/react";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { server } from "@/mocks/node";

import { renderWithQuery, setCsrfCookie } from "../support/render";

beforeEach(() => setCsrfCookie());
afterEach(() => vi.restoreAllMocks());

describe("Add buttons watch the basket quietly (L-2)", () => {
  it("logs no 'No queryFn' message and never reads the basket by itself", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let reads = 0;
    server.use(
      http.get("*/api/v1/basket", () => {
        reads += 1;
        return undefined; // the usual mock answers
      }),
    );
    const { rerender } = renderWithQuery(<AddToBasketButton slug="sukuma-wiki" kind="product" itemName="Sukuma wiki bunch" />);
    rerender(<AddToBasketButton slug="sukuma-wiki" kind="product" itemName="Sukuma wiki bunch" />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    const messages = errors.mock.calls.map((call) => String(call[0]));
    expect(messages.filter((m) => m.includes("No queryFn"))).toEqual([]);
    expect(reads).toBe(0);
  });
});

/**
 * JS budget (Phase 6 plan §7, O-13 Option B): the stepper code
 * (basket-control.tsx) must not load just because a page with Add buttons
 * opened. It loads when the item is in the basket, or on intent (hover, focus,
 * touch), so a visitor with an empty basket downloads it only by adding.
 */
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { addLine, getBasket } from "@/features/cart/basket-api";
import { BASKET_QUERY_KEY } from "@/features/cart/basket-query";
import { renderWithQuery, setCsrfCookie } from "../support/render";

const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/features/cart/basket-control", async (importOriginal) => {
  loaded.count += 1;
  return importOriginal();
});

async function settle(ms = 100) {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

// Order matters: a module loads once per file, so the two tests that check it
// was NOT loaded before intent come first, before any test loads it.
beforeEach(() => {
  setCsrfCookie();
  loaded.count = 0;
});

describe("Add button: stepper code loads only when needed (budget, O-13)", () => {
  it("item not in the basket: the plain Add button only, the stepper code is never requested", async () => {
    const { client } = renderWithQuery(
      <AddToBasketButton
        slug="sukuma-wiki"
        kind="product"
        itemName="Sukuma wiki bunch"
      />,
    );
    client.setQueryData(BASKET_QUERY_KEY, await getBasket()); // the header has read an empty basket
    await settle(300);
    expect(
      screen.getByRole("button", { name: "Add Sukuma wiki bunch to basket" }),
    ).toBeInTheDocument();
    expect(loaded.count).toBe(0);
  });

  it("a touch on Add starts the stepper download (intent), before the API answers", async () => {
    renderWithQuery(
      <AddToBasketButton
        slug="tomatoes-1kg"
        kind="product"
        itemName="Tomatoes 1kg"
      />,
    );
    await settle();
    expect(loaded.count).toBe(0);
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Add Tomatoes 1kg to basket" }),
    );
    await vi.waitFor(() => expect(loaded.count).toBe(1));
  });

  it("item already in the basket: the stepper loads and shows its quantity", async () => {
    await addLine("product", "sukuma-wiki");
    const { client } = renderWithQuery(
      <AddToBasketButton
        slug="sukuma-wiki"
        kind="product"
        itemName="Sukuma wiki bunch"
      />,
    );
    client.setQueryData(BASKET_QUERY_KEY, await getBasket());
    expect(
      await screen.findByRole(
        "button",
        { name: "One more Sukuma wiki bunch" },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  });
});

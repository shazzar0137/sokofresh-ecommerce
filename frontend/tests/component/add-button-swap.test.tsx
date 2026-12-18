/**
 * Review findings on the Add → stepper swap (WS-2): with the stepper code slow
 * to arrive (here 3.6 s, longer than the focus intent's 3 s), the plain button
 * must stay (same element, keeping focus), stay busy so a second press cannot
 * add again, and hand focus to "+" when the stepper arrives (WCAG 2.4.3).
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { server } from "@/mocks/node";
import { renderWithQuery, setCsrfCookie } from "../support/render";

vi.mock("@/features/cart/basket-control", async (importOriginal) => {
  await new Promise((resolve) => setTimeout(resolve, 3600));
  return importOriginal();
});

beforeEach(() => setCsrfCookie());

describe("Add → stepper with slow stepper code (review: focus and busy state)", () => {
  it("keyboard Add: focus stays on the busy button, a second press adds nothing, then focus moves to '+'", async () => {
    let adds = 0;
    server.use(
      http.post("*/api/v1/basket/lines", () => {
        adds += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(
      <AddToBasketButton
        slug="sukuma-wiki"
        kind="product"
        itemName="Sukuma wiki bunch"
      />,
    );
    await user.tab();
    const add = screen.getByRole("button", {
      name: "Add Sukuma wiki bunch to basket",
    });
    expect(add).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(adds).toBe(1));
    // Added; the stepper is still downloading: the same button, busy, still focused.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(add).toBeInTheDocument();
    expect(add).toHaveFocus();
    expect(add).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(adds).toBe(1);
    const plus = await screen.findByRole(
      "button",
      { name: "One more Sukuma wiki bunch" },
      { timeout: 6000 },
    );
    await waitFor(() => expect(plus).toHaveFocus());
  }, 15_000);
});

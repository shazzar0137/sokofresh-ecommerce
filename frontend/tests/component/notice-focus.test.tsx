import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NoticeRegion from "@/features/cart/notice-region";
import { __resetBasketNoticeForTests, announceBasket } from "@/features/cart/notice-store";

/**
 * KI-048: the message box moves keyboard focus clear of itself (WCAG 2.4.11), but a mouse
 * press must not scroll the page between press and release, or the click is lost.
 */
describe("Message box and focus (KI-048)", () => {
  const scroll = vi.fn();
  beforeEach(() => {
    scroll.mockReset();
    Element.prototype.scrollIntoView = scroll;
    // Every element sits in the same place, so the message box covers each button.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 0, y: 600, width: 400, height: 60 }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    __resetBasketNoticeForTests();
  });

  function setup() {
    const pressed = vi.fn();
    render(
      <>
        <button type="button">First</button>
        <button type="button" onClick={pressed}>
          Review your order
        </button>
        <NoticeRegion />
      </>,
    );
    announceBasket("You are signed in.");
    return pressed;
  }

  /** The box checks once when it appears (one animation frame later); that check is not under test. */
  async function boxShown() {
    expect(await screen.findByText("You are signed in.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Dismiss message" })).toBeInTheDocument());
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    scroll.mockReset();
  }

  it("a mouse press on a covered button is not scrolled away: the click goes through", async () => {
    const user = userEvent.setup();
    const pressed = setup();
    await boxShown();
    await user.click(screen.getByRole("button", { name: "Review your order" }));
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("keyboard focus under the box is still moved clear of it, also after a mouse press", async () => {
    const user = userEvent.setup();
    setup();
    await boxShown();
    await user.click(screen.getByRole("button", { name: "First" }));
    expect(scroll).not.toHaveBeenCalled();
    await user.tab();
    expect(screen.getByRole("button", { name: "Review your order" })).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
  });
});

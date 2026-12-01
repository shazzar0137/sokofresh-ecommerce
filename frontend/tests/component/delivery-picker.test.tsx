import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mapZones } from "@/features/catalogue/mappers";
import { DeliveryAreaPicker, DeliveryEstimate } from "@/features/delivery/delivery-area-picker";
import { __deliveryAreaStorageKey, __resetDeliveryAreaForTests } from "@/features/delivery/delivery-area-store";
import { deliveryZones } from "@/mocks/fixtures/catalogue";

const zones = mapZones(deliveryZones);

afterEach(() => {
  window.localStorage.clear();
  __resetDeliveryAreaForTests();
  vi.restoreAllMocks();
});

function setup() {
  const user = userEvent.setup();
  render(
    <>
      <DeliveryAreaPicker zones={zones} variant="hero" />
      <DeliveryEstimate zones={zones} />
    </>,
  );
  return user;
}

describe("DeliveryAreaPicker (FE-30, A-8, A-12)", () => {
  it("prompts for an area before one is chosen, without promising a time", () => {
    setup();
    expect(screen.getByRole("button", { name: /Choose your area/ })).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.getByText("Choose your area to see delivery times and fees.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/minutes/);
  });

  it("opens a dialog listing zones by county, with fee and estimate from the API", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Choose your area/ }));
    const dialog = await screen.findByRole("dialog", { name: "Where should we deliver?" });
    expect(within(dialog).getByRole("region", { name: "Nairobi County" })).toBeInTheDocument();
    const kilimani = within(dialog).getByRole("button", { name: /Kilimani/ });
    expect(kilimani).toHaveTextContent(/Usually arrives 45–75 minutes.*Delivery KES.150, free from KES.1,500/);
    expect(within(dialog).getByRole("button", { name: /Ruaka/ })).toHaveTextContent("Delivered in time slots");
    expect(within(dialog).getByRole("button", { name: /Kitengela/ })).toHaveTextContent("Free delivery");
    expect(within(dialog).getByText(/My area isn’t listed/)).toBeInTheDocument();
  });

  it("filters by name, area covered or county, and says when nothing matches", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Choose your area/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("searchbox", { name: "Search areas" }), "kileleshwa");
    expect(within(dialog).getAllByRole("button", { pressed: false }).map((b) => b.textContent)).toEqual([
      expect.stringContaining("Kilimani"),
    ]);
    expect(within(dialog).getByText("1 area matches")).toBeInTheDocument();
    await user.clear(within(dialog).getByRole("searchbox"));
    await user.type(within(dialog).getByRole("searchbox"), "mombasa");
    expect(within(dialog).getByText(/No area matches “mombasa”/)).toBeInTheDocument();
  });

  it("choosing an area closes the dialog, returns focus, updates the estimate and remembers only the slug", async () => {
    const user = setup();
    const trigger = screen.getByRole("button", { name: /Choose your area/ });
    await user.click(trigger);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Kilimani/ }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Kilimani/ })).toHaveFocus());
    expect(screen.getByText("Usually arrives 45–75 minutes after you order")).toBeInTheDocument();
    expect(screen.getByText(/We confirm the time for your address at checkout/)).toBeInTheDocument();
    expect(window.localStorage.getItem(__deliveryAreaStorageKey)).toBe("kilimani");
  });

  it("marks the chosen area as pressed when reopened", async () => {
    window.localStorage.setItem(__deliveryAreaStorageKey, "ruaka");
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Ruaka/ }));
    expect(within(await screen.findByRole("dialog")).getByRole("button", { name: /Ruaka/, pressed: true })).toBeInTheDocument();
  });

  it("closes with Escape and returns focus to the button", async () => {
    const user = setup();
    const trigger = screen.getByRole("button", { name: /Choose your area/ });
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search areas" })).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it.each([["<img src=x>"], ["kilimani; drop"], ["Kilimani"], ["k".repeat(61)], [""]])(
    "ignores a stored value that is not a valid slug: %j (QA-6)",
    (stored) => {
      window.localStorage.setItem(__deliveryAreaStorageKey, stored);
      setup();
      expect(screen.getByRole("button", { name: /Choose your area/ })).toBeInTheDocument();
    },
  );

  it("ignores a valid slug that is no longer a delivery zone", () => {
    window.localStorage.setItem(__deliveryAreaStorageKey, "westlands");
    setup();
    expect(screen.getByRole("button", { name: /Choose your area/ })).toBeInTheDocument();
  });

  it("picks up a choice made in another tab (storage event)", async () => {
    setup();
    window.localStorage.setItem(__deliveryAreaStorageKey, "ruaka");
    window.dispatchEvent(new StorageEvent("storage", { key: __deliveryAreaStorageKey }));
    expect(await screen.findByText("Delivered in time slots")).toBeInTheDocument();
  });

  it("still works when storage is blocked (private mode)", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Choose your area/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Ruaka/ }));
    expect(screen.getByText("Delivered in time slots")).toBeInTheDocument();
  });
});

/**
 * Reviews F0 (accessibility M3, performance M2): checkout steps now download when
 * the customer reaches them. If that download fails (a dropped mobile connection),
 * the step says so and offers a reload; the rest of the checkout stays on screen.
 */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AddressForm } from "@/components/checkout/address-form";
import { CheckoutFlow } from "@/components/checkout/checkout-flow";
import { mapZones } from "@/features/catalogue/mappers";
import { deliveryZones } from "@/mocks/fixtures/catalogue";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout, mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";
import { http, HttpResponse } from "msw";

import { renderWithQuery, setCsrfCookie } from "../support/render";

// The delivery step's code, and the wording for a failed address save, cannot be downloaded.
vi.mock("@/components/checkout/delivery-step", () => {
  throw new Error("Failed to fetch dynamically imported module");
});
vi.mock("@/components/checkout/address-errors", () => {
  throw new Error("Failed to fetch dynamically imported module");
});
vi.mock("@/config/public-env", async (original) => ({ ...(await original<typeof import("@/config/public-env")>()), googleMapsApiKey: "test-key" }));
vi.mock("@/components/checkout/maps/address-picker", () => ({
  default: ({ onPinChange }: { onPinChange: (pin: { latitude: string; longitude: string }, source: "search") => void }) => (
    <button type="button" onClick={() => onPinChange({ latitude: "-1.292100", longitude: "36.782100" }, "search")}>
      Pin in nairobi
    </button>
  ),
}));

const SID = "msw";
const zones = mapZones(deliveryZones);

beforeEach(() => {
  setCsrfCookie();
  vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the caught error
});

describe("A step whose code does not download", () => {
  it("says the step didn't load and offers a reload; the steps and their headings stay", async () => {
    mockStore().requestCode(SID, { phone: "+254700000123" }, "token");
    mockStore().confirmCode(SID, { code: MOCK_SMS_CODE });
    expect(mockStore().addLine(SID, { product: "sukuma-wiki", quantity: 1 }).status).toBe(200);
    mockCheckout().checkout.createAddress(SID, { label: "", address_text: "Green Court", zone: "kilimani", pin_confirmed: true, latitude: "-1.292100", longitude: "36.782100" });
    const user = userEvent.setup();
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    expect(await screen.findByRole("heading", { name: "This part of the checkout didn’t load" })).toBeVisible();
    expect(screen.getByText(/Check your connection, then reload the page/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeVisible();
    // The checkout itself is still there: the step headings and the chosen address.
    expect(screen.getByRole("heading", { name: /Step 2 of 4: Delivery time/ })).toHaveFocus();
    expect(screen.getByRole("heading", { name: /Step 1 of 4: Delivery address/ })).toBeVisible();
  });
});

describe("A failed address save whose wording does not download", () => {
  it("still says the address was not saved and to check the connection", async () => {
    mockStore().requestCode(SID, { phone: "+254700000123" }, "token");
    mockStore().confirmCode(SID, { code: MOCK_SMS_CODE });
    server.use(
      http.post("*/api/v1/addresses", () =>
        HttpResponse.json({ type: "about:blank", title: "x", status: 503, detail: "x", code: "geo_unavailable", errors: [] }, { status: 503, headers: { "Content-Type": "application/problem+json" } }),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Plot 3");
    await user.click(screen.getByRole("button", { name: "Set the pin on the map" }));
    await user.click(await screen.findByRole("button", { name: "Pin in nairobi" }));
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t save the address.");
    expect(alert).toHaveTextContent("Please check your connection, then try again.");
    expect(screen.getByRole("button", { name: "Save address" })).toBeVisible();
  });
});

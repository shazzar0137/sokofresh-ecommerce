import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AddressForm } from "@/components/checkout/address-form";
import { AddressStep } from "@/components/checkout/address-step";
import { CheckoutFlow } from "@/components/checkout/checkout-flow";
import { DeliveryStep } from "@/components/checkout/delivery-step";
import type { PinPoint, PinSource } from "@/components/checkout/maps/address-picker";
import { PaymentStep } from "@/components/checkout/payment-step";
import { ReviewStep, type AttemptStore } from "@/components/checkout/review-step";
import { OrderDetail } from "@/components/orders/order-detail";
import { OrderList } from "@/components/orders/order-list";
import { SignInGate } from "@/components/orders/sign-in-gate";
import { navigateFully } from "@/features/authentication/full-navigation";
import { mapZones } from "@/features/catalogue/mappers";
import type { Address, DeliveryQuote, Order } from "@/features/checkout/checkout-api";
import { deliveryZones } from "@/mocks/fixtures/catalogue";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout, mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { axeViolations, describeViolations } from "../support/axe";
import { navigation } from "../support/next-navigation";
import { mapButton } from "../support/map";
import { renderWithQuery, setCsrfCookie } from "../support/render";

/**
 * Checkout components (WS-4) against the MSW mocks of contract v0.4.0
 * (validated in tests/contract/checkout-mock.contract.test.ts). Google is
 * never loaded: AddressPicker is replaced by a stand-in that places the pin.
 */

vi.mock("@/features/authentication/full-navigation", () => ({ navigateFully: vi.fn() }));
vi.mock("@/config/public-env", async (original) => ({ ...(await original<typeof import("@/config/public-env")>()), googleMapsApiKey: "test-key" }));

const PINS: Record<string, PinPoint> = {
  nairobi: { latitude: "-1.292100", longitude: "36.782100" },
  machakos: { latitude: "-1.520000", longitude: "37.260000" },
  kiambu: { latitude: "-1.030000", longitude: "36.850000" },
};

vi.mock("@/components/checkout/maps/address-picker", () => ({
  default: ({ onPinChange, onPlaceChosen }: { onPinChange: (pin: PinPoint, source: PinSource) => void; onPlaceChosen?: (p: { placeId: string; formattedAddress: string }) => void }) => (
    <div>
      {Object.entries(PINS).map(([name, pin]) => (
        <button key={name} type="button" onClick={() => onPinChange(pin, "search")}>
          Pin in {name}
        </button>
      ))}
      <button type="button" onClick={() => onPlaceChosen?.({ placeId: "p1", formattedAddress: "Green Court, Kilimani" })}>
        Choose Green Court
      </button>
    </div>
  ),
}));

const zones = mapZones(deliveryZones);
const SID = "msw";

function signIn(phone = "+254700000123") {
  mockStore().requestCode(SID, { phone }, "token");
  mockStore().confirmCode(SID, { code: MOCK_SMS_CODE });
}

function addToBasket(product = "sukuma-wiki", quantity = 1) {
  expect(mockStore().addLine(SID, { product, quantity }).status).toBe(200);
}

function saveAddress(zone = "kilimani", pin = PINS.nairobi!): Address {
  const answer = mockCheckout().checkout.createAddress(SID, { address_text: "Green Court, Apt 4B", zone, pin_confirmed: true, ...pin });
  expect(answer.status).toBe(201);
  return answer.body as Address;
}

function quoteFor(address: Address): DeliveryQuote {
  const answer = mockCheckout().checkout.quote(SID, { address: address.id });
  expect(answer.status).toBe(200);
  return answer.body as DeliveryQuote;
}

beforeEach(() => {
  setCsrfCookie();
  navigation.replace.mockReset();
  vi.mocked(navigateFully).mockReset();
});

describe("AddressForm: the map opens on a tap (D-102, F0)", () => {
  it("shows no map until the customer taps \"Set the pin on the map\"; then focus moves to the map", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    const open = screen.getByRole("button", { name: "Set the pin on the map" });
    expect(open).toHaveAccessibleDescription(/rider uses the pin to find you/i);
    expect(screen.queryByRole("button", { name: "Pin in nairobi" })).not.toBeInTheDocument();
    await user.click(open);
    expect(screen.getByRole("group", { name: "Map for the delivery pin" })).toHaveFocus();
    expect(await screen.findByRole("button", { name: "Pin in nairobi" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Set the pin on the map" })).not.toBeInTheDocument();
  });

  it("saving with no pin says so and focuses the map button, which reads the message", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Green Court");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(screen.getByText("Place the pin on the map where we should deliver.")).toBeVisible();
    const open = screen.getByRole("button", { name: "Set the pin on the map" });
    expect(open).toHaveFocus();
    expect(open).toHaveAccessibleDescription(/Place the pin on the map where we should deliver\./);
  });

  it("shows plainly when the pin is placed and when it moves, until the box is ticked (KI-049)", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Set the pin on the map" }));
    await user.click(await mapButton(user, "Pin in nairobi"));
    const placed = screen.getByText("Pin placed. Check that it is where the rider should come, then tick the box below.");
    expect(placed).toBeVisible();
    // Shown, not a live region: the map itself announces each move (review F0 a11y M1).
    expect(placed.closest('[role="status"], [aria-live]')).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    expect(screen.queryByText(/then tick the box below/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pin in kiambu" }));
    expect(screen.getByText("Pin moved. Check it again, then tick the box below.")).toBeVisible();
  });

  it("the \"outside the area\" message goes away when the pin is moved (acceptance I-4)", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Ruaka Square");
    await user.click(screen.getByRole("button", { name: "Set the pin on the map" }));
    await user.click(await mapButton(user, "Pin in kiambu"));
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This pin is in Kiambu County, outside Kilimani.");
    await user.click(screen.getByRole("button", { name: "Pin in nairobi" }));
    expect(screen.queryByText("This pin is in Kiambu County, outside Kilimani.")).not.toBeInTheDocument();
  });
});

describe("AddressForm", () => {
  it("checks the area, address words, pin and its confirmation before sending, focusing the first problem", async () => {
    signIn();
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithQuery(<AddressForm zones={zones} initialZone={null} onSaved={onSaved} />);
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(screen.getByLabelText("Delivery area")).toHaveFocus();
    expect(screen.getByText("Choose your delivery area.")).toBeVisible();
    expect(screen.getByText(/Tell the rider where to come/)).toBeVisible();
    expect(screen.getByText(/Place the pin on the map/)).toBeVisible();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("saves with the confirmed pin; a moved pin needs confirming again; a chosen place fills the address", async () => {
    signIn();
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={onSaved} />);
    expect(screen.getByLabelText("Delivery area")).toHaveValue("kilimani");
    await user.click(await mapButton(user, "Choose Green Court"));
    expect(screen.getByLabelText("Address for the rider")).toHaveValue("Green Court, Kilimani");
    const confirm = screen.getByRole("checkbox", { name: "The pin is where the rider should come." });
    expect(confirm).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Pin in nairobi" }));
    await user.click(confirm);
    await user.click(screen.getByRole("button", { name: "Pin in kiambu" }));
    expect(confirm).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Pin in nairobi" }));
    await user.click(confirm);
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0]![0]).toMatchObject({ address_text: "Green Court, Kilimani", county: "nairobi", place_id: "p1", zone: { slug: "kilimani" } });
  });

  it("a pin in another county keeps the input, unticks the pin and offers that county's areas", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Ruaka Square");
    await user.click(await mapButton(user, "Pin in kiambu"));
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This pin is in Kiambu County, outside Kilimani.");
    expect(screen.getByLabelText("Address for the rider")).toHaveValue("Ruaka Square");
    expect(screen.getByRole("checkbox", { name: "The pin is where the rider should come." })).not.toBeChecked();
    await user.click(within(alert).getByRole("button", { name: "Use Ruaka" }));
    expect(screen.getByLabelText("Delivery area")).toHaveValue("ruaka");
    expect(screen.getByLabelText("Delivery area")).toHaveFocus(); // the message (and its button) went away
  });

  it.each([
    [503, "geo_unavailable", "We couldn’t check the pin just now."],
    [409, "zone_unavailable", "We don’t deliver to Kilimani right now."],
    [409, "address_limit", "You already have 20 saved addresses."],
    [429, "rate_limited", "We couldn’t save the address."],
  ])("server %s %s keeps the form and explains", async (status, code, text) => {
    signIn();
    server.use(http.post("*/api/v1/addresses", () => HttpResponse.json({ type: "about:blank", title: "x", status, detail: "x", code, errors: [] }, { status })));
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Green Court");
    await user.click(await mapButton(user, "Pin in nairobi"));
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.getByLabelText("Address for the rider")).toHaveValue("Green Court");
  });

  it("has no axe violations, with errors shown", async () => {
    const user = userEvent.setup();
    const { container } = renderWithQuery(<AddressForm zones={zones} initialZone={null} onSaved={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Save address" }));
    const violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
    // And with the map open (the stand-in map), errors still shown.
    await mapButton(user, "Pin in nairobi");
    const open = await axeViolations(container);
    expect(open, describeViolations(open)).toEqual([]);
  });
});

describe("DeliveryStep", () => {
  it("fast zone: the arrival estimate and fee; continue without a slot", async () => {
    signIn();
    addToBasket();
    const quote = quoteFor(saveAddress());
    const onContinue = vi.fn();
    renderWithQuery(<DeliveryStep quote={quote} selectedSlot={null} notice={null} onContinue={onContinue} />);
    expect(screen.getByText("Fast delivery to Kilimani")).toBeVisible();
    expect(screen.getByText(/Arrives in about/)).toBeVisible();
    expect(screen.getByText(/Delivery KES 150/)).toBeVisible();
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(onContinue).toHaveBeenCalledWith(null);
  });

  it("slot zone: days as groups, closed slots disabled, a choice is required", async () => {
    signIn();
    addToBasket();
    const quote = quoteFor(saveAddress("ruaka", PINS.kiambu));
    const onContinue = vi.fn();
    const user = userEvent.setup();
    const { container } = renderWithQuery(<DeliveryStep quote={quote} selectedSlot={null} notice={null} onContinue={onContinue} />);
    expect(within(screen.getByRole("group", { name: "Delivery times" })).getAllByRole("group")).toHaveLength(7); // one per day
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(screen.getByRole("group", { name: "Delivery times" })).toHaveAccessibleDescription("Choose a delivery time.");
    const open = quote.slots.find((s) => s.is_available)!;
    const radios = screen.getAllByRole("radio");
    expect(radios.find((r) => !(r as HTMLInputElement).disabled)).toHaveFocus();
    expect(radios.filter((r) => (r as HTMLInputElement).disabled)).toHaveLength(quote.slots.filter((s) => !s.is_available).length);
    await user.click(radios.find((r) => (r as HTMLInputElement).value === open.id)!);
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(onContinue).toHaveBeenCalledWith(open.id);
    const violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  it("stock problems send the customer to the basket first", () => {
    signIn();
    addToBasket("tomatoes-1kg", 3);
    mockStore().setStock("tomatoes-1kg", 1);
    const quote = quoteFor(saveAddress());
    renderWithQuery(<DeliveryStep quote={quote} selectedSlot={null} notice={null} onContinue={vi.fn()} />);
    expect(screen.getByText("Some items aren’t available in the amounts in your basket")).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to your basket" })).toHaveAttribute("href", "/basket");
    expect(screen.queryByRole("button", { name: "Continue to payment" })).not.toBeInTheDocument();
  });
});

describe("PaymentStep", () => {
  it("offers only the allowed options; pay now explains the hold and how to pay (F1)", async () => {
    const onContinue = vi.fn();
    const { unmount } = renderWithQuery(<PaymentStep options={["pay_now", "pay_on_delivery"]} holdMinutes={45} selected={null} notice={null} onContinue={onContinue} />);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByText("We hold your items for 45 minutes after you order, while you pay.")).toBeVisible();
    expect(screen.getByText(/Pay the exact amount with M-Pesa, then send us the code from your M-Pesa message/)).toBeVisible();
    expect(screen.queryByText(/Payment opens soon/)).not.toBeInTheDocument();
    unmount();
    renderWithQuery(<PaymentStep options={["pay_on_delivery"]} holdMinutes={45} selected={null} notice={null} onContinue={onContinue} />);
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Pay on delivery/ })).toBeChecked(); // the only option
    await userEvent.setup().click(screen.getByRole("button", { name: "Review your order" }));
    expect(onContinue).toHaveBeenCalledWith("pay_on_delivery");
  });

  it("no option allowed: ordering is paused, with Check again", async () => {
    const onCheckAgain = vi.fn();
    renderWithQuery(<PaymentStep options={[]} holdMinutes={30} selected={null} notice={null} onContinue={vi.fn()} onCheckAgain={onCheckAgain} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Check again" }));
    expect(onCheckAgain).toHaveBeenCalled();
    expect(screen.getByText("Ordering is paused right now")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review your order" })).not.toBeInTheDocument();
  });
});

function memoryStore(): AttemptStore {
  let attempt: ReturnType<AttemptStore["get"]> = null;
  return { get: () => attempt, set: (next) => void (attempt = next) };
}

describe("ReviewStep (placing the order)", () => {
  function setup(timing: "pay_now" | "pay_on_delivery" = "pay_on_delivery", attemptStore: AttemptStore = memoryStore()) {
    signIn();
    addToBasket("sukuma-wiki", 2);
    const address = saveAddress();
    const quote = quoteFor(address);
    const onPlaced = vi.fn();
    const onBack = vi.fn();
    const view = renderWithQuery(
      <ReviewStep address={address} quote={quote} slot={null} timing={timing} holdMinutes={30} items={[{ id: "l1", name: "Sukuma wiki bunch", quantity: 2 }]} onPlaced={onPlaced} onBack={onBack} attemptStore={attemptStore} />,
    );
    return { address, quote, onPlaced, onBack, attemptStore, ...view };
  }

  it("shows the server's totals and places the order only after the server confirms", async () => {
    const { quote, onPlaced } = setup();
    expect(screen.getByLabelText("Order total")).toHaveTextContent(`KES ${quote.total_kes}`);
    await userEvent.setup().click(screen.getByRole("button", { name: "Place order" }));
    await waitFor(() => expect(onPlaced).toHaveBeenCalledTimes(1));
    expect((onPlaced.mock.calls[0]![0] as Order).reference).toMatch(/^SF-/);
  });

  it("a double press sends one request", async () => {
    const keys: string[] = [];
    server.use(
      http.post("*/api/v1/orders", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key")!);
        await delay(100);
        return HttpResponse.json({ type: "about:blank", title: "x", status: 409, detail: "x", code: "slot_full", errors: [], totals: null }, { status: 409 });
      }),
    );
    setup();
    const button = screen.getByRole("button", { name: "Place order" });
    act(() => {
      button.click();
      button.click();
    });
    expect(await screen.findByRole("button", { name: "Placing your order…" })).toHaveAttribute("aria-disabled", "true"); // stays focusable
    await waitFor(() => expect(keys).toHaveLength(1));
  });

  it("price_changed: fresh totals, no Place order until accepted, then a new key with the new total", async () => {
    const sent: { key: string; total: number }[] = [];
    let first = true;
    server.use(
      http.post("*/api/v1/orders", async ({ request }) => {
        const body = (await request.clone().json()) as { expected_total_kes: number };
        sent.push({ key: request.headers.get("Idempotency-Key")!, total: body.expected_total_kes });
        if (first) {
          first = false;
          return HttpResponse.json(
            { type: "about:blank", title: "x", status: 409, detail: "x", code: "price_changed", errors: [], totals: { subtotal_kes: 70, kit_savings_kes: 0, delivery_fee_kes: 150, total_kes: 220 } },
            { status: 409 },
          );
        }
        return undefined; // fall through to the mock: it answers price_changed again (its total is the real one)
      }),
    );
    const { onPlaced } = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Prices have changed since you started");
    expect(within(alert).getByLabelText("New order total")).toHaveTextContent("KES 220");
    expect(screen.queryByRole("button", { name: "Place order" })).not.toBeInTheDocument();
    await waitFor(() => expect(within(alert).getByRole("button", { name: "Use the new total" })).toHaveFocus());
    await user.click(within(alert).getByRole("button", { name: "Use the new total" }));
    expect(screen.getByLabelText("Order total")).toHaveTextContent("KES 220");
    await waitFor(() => expect(screen.getByRole("button", { name: "Place order" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Place order" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
    expect(sent[1]!.total).toBe(220);
    expect(onPlaced).not.toHaveBeenCalled();
  });

  it("out_of_stock names the items and links to the basket; nothing is shown as placed", async () => {
    const { onPlaced } = setup();
    mockStore().setStock("sukuma-wiki", 1);
    await userEvent.setup().click(screen.getByRole("button", { name: "Place order" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Sukuma wiki bunch: only 1 left (you asked for 2)");
    expect(within(alert).getByRole("link", { name: "Go to your basket" })).toHaveAttribute("href", "/basket");
    expect(onPlaced).not.toHaveBeenCalled();
  });

  it.each([
    ["slot_full", "delivery", /just filled up/],
    ["slot_unavailable", "delivery", /has closed/],
    ["zone_unavailable", "address", /don’t deliver to Kilimani/],
    ["address_outside_zone", "address", /no longer inside its delivery area/],
    ["payment_timing_unavailable", "payment", /isn’t available right now/],
  ])("%s sends the customer back to the %s step", async (code, step, message) => {
    const status = code === "address_outside_zone" ? 422 : 409;
    server.use(http.post("*/api/v1/orders", () => HttpResponse.json({ type: "about:blank", title: "x", status, detail: "x", code, errors: [] }, { status })));
    const { onBack } = setup("pay_now");
    await userEvent.setup().click(screen.getByRole("button", { name: "Place order" }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(onBack.mock.calls[0]![0]).toMatchObject({ step, message: expect.stringMatching(message) });
    if (code === "payment_timing_unavailable") expect(onBack.mock.calls[0]![0].unavailableTiming).toBe("pay_now");
  });

  it("no answer: retried automatically with one key; the next press repeats that same key", async () => {
    const keys: string[] = [];
    server.use(
      http.post("*/api/v1/orders", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key")!);
        return HttpResponse.error();
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      setup();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm your order");
      expect(keys).toHaveLength(3);
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      await waitFor(() => expect(keys).toHaveLength(6));
      expect(new Set(keys).size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an unanswered attempt is repeated with its key even after the step is left and re-entered (review F-1)", async () => {
    let calls = 0;
    const keys: string[] = [];
    server.use(
      http.post("*/api/v1/orders", async ({ request }) => {
        calls += 1;
        keys.push(request.headers.get("Idempotency-Key")!);
        if (calls <= 3) {
          // The order is placed, but the answer is lost on the way back.
          mockCheckout().checkout.placeOrder(SID, request.headers.get("Idempotency-Key"), await request.clone().json());
          return HttpResponse.error();
        }
        return undefined; // the mock replays the original order (200)
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { attemptStore, unmount, address, quote } = setup();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm your order");
      unmount(); // the customer clicks "Change", then comes back to the review step
      expect(attemptStore.get()).not.toBeNull();
      const replaced = vi.fn();
      renderWithQuery(
        <ReviewStep
          address={address}
          quote={quote}
          slot={null}
          timing="pay_on_delivery"
          holdMinutes={30}
          items={[{ id: "l1", name: "Sukuma wiki bunch", quantity: 2 }]}
          onPlaced={replaced}
          onBack={vi.fn()}
          attemptStore={attemptStore}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await waitFor(() => expect(replaced).toHaveBeenCalledTimes(1));
      expect(new Set(keys).size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("too_many_open_orders (v0.4.1) explains the limit, links to the orders and keeps everything", async () => {
    signIn();
    addToBasket("sukuma-wiki", 2);
    mockCheckout().checkout.checkoutHooks.setMaxOpenOrders(1);
    const address = saveAddress();
    const first = mockCheckout().checkout.placeOrder(SID, crypto.randomUUID(), { address: address.id, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: quoteFor(address).total_kes });
    expect(first.status).toBe(201);
    addToBasket("sukuma-wiki", 1);
    const onPlaced = vi.fn();
    const onBack = vi.fn();
    renderWithQuery(<ReviewStep address={address} quote={quoteFor(address)} slot={null} timing="pay_on_delivery" holdMinutes={30} items={[{ id: "l1", name: "Sukuma wiki bunch", quantity: 1 }]} onPlaced={onPlaced} onBack={onBack} attemptStore={memoryStore()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Place order" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You have too many open orders right now");
    expect(alert).toHaveTextContent("You already have 1 order on the way or waiting (the most at one time is 1).");
    expect(within(alert).getByRole("link", { name: "See your orders" })).toHaveAttribute("href", "/orders");
    expect(screen.getByRole("button", { name: "Place order" })).toBeEnabled();
    expect(onPlaced).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("too_many_open_orders without readable numbers still explains", async () => {
    server.use(http.post("*/api/v1/orders", () => HttpResponse.json({ type: "about:blank", title: "x", status: 409, detail: "x", code: "too_many_open_orders", errors: [], limit: "five" }, { status: 409 })));
    setup();
    await userEvent.setup().click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You already have the most orders we can take at one time.");
  });

  it("an empty basket (placed in another tab) points to the orders; signed out asks to sign in", async () => {
    setup();
    mockStore().removeLine(SID, (mockStore().getBasket(SID).body as { lines: { id: string }[] }).lines[0]!.id);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your basket is empty");
    expect(screen.getByRole("link", { name: "Your orders" })).toHaveAttribute("href", "/orders");
    server.use(http.post("*/api/v1/orders", () => HttpResponse.json({ type: "about:blank", title: "x", status: 401, detail: "x", code: "not_authenticated", errors: [] }, { status: 401 })));
    await user.click(screen.getByRole("button", { name: "Place order" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("You’ve been signed out"));
  });
});

describe("CheckoutFlow", () => {
  it("signed out: asks to sign in (full page load to /sign-in)", async () => {
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_now"]} holdMinutes={30} />);
    expect(await screen.findByRole("heading", { name: "Sign in to check out" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheckout");
  });

  it("empty basket: links to the shop", async () => {
    signIn();
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_now"]} holdMinutes={30} />);
    expect(await screen.findByRole("heading", { name: "Your basket is empty" })).toBeVisible();
  });

  it("goes through every step with a saved address, focusing each step's heading, then opens the order", async () => {
    signIn();
    addToBasket();
    saveAddress("ruaka", PINS.kiambu);
    const user = userEvent.setup();
    const { container } = renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_now", "pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 2 of 4: Delivery time/ })).toHaveFocus());
    const radios = await screen.findAllByRole("radio");
    await user.click(radios.find((r) => !(r as HTMLInputElement).disabled)!);
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 3 of 4: Payment/ })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Change delivery address" })).toBeVisible();
    await user.click(await screen.findByRole("radio", { name: /Pay on delivery/ }));
    await user.click(screen.getByRole("button", { name: "Review your order" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 4 of 4: Review/ })).toHaveFocus());
    let violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
    await user.click(await screen.findByRole("button", { name: "Place order" }));
    // A full page load (the order page gets its own security policy, not checkout's).
    await waitFor(() => expect(navigateFully).toHaveBeenCalledWith(expect.stringMatching(/^\/orders\/SF-[0-9A-Z]{8}\?placed=1$/)));
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(/Order SF-.* placed/);
    violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  it("quote answers address_outside_zone (v0.4.1): back to the address step with the placement message; another address continues", async () => {
    signIn();
    addToBasket();
    const moved = saveAddress("kilimani");
    mockCheckout().checkout.checkoutHooks.movePin(moved.id, PINS.kiambu!.latitude, PINS.kiambu!.longitude); // the area's boundary changed
    const user = userEvent.setup();
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    const heading = screen.getByRole("heading", { name: /Step 1 of 4: Delivery address/ });
    await waitFor(() => expect(heading).toHaveAccessibleDescription(/no longer/));
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAccessibleDescription(/no longer inside its delivery area/);
    expect(screen.getByRole("radio", { name: /Green Court/ })).not.toBeChecked();
    saveAddress("ruaka", PINS.kiambu);
    await user.click(screen.getByRole("button", { name: "Add a new address" }));
    await user.selectOptions(await screen.findByLabelText("Delivery area"), "kilimani");
    await user.type(screen.getByLabelText("Address for the rider"), "Plot 3");
    await user.click(await mapButton(user, "Pin in nairobi"));
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 2 of 4: Delivery time/ })).toHaveFocus());
    expect(await screen.findByText("Fast delivery to Kilimani")).toBeVisible();
  });

  it("a quote that turns outside the zone after it first worked: choosing the same address again reads it afresh and focus returns to the address step (review L1)", async () => {
    signIn();
    addToBasket();
    const moved = saveAddress("kilimani");
    const user = userEvent.setup();
    const { client } = renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    expect(await screen.findByText("Fast delivery to Kilimani")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    // The area's boundary changes and the quote is read again (and kept with its old data).
    mockCheckout().checkout.checkoutHooks.movePin(moved.id, PINS.kiambu!.latitude, PINS.kiambu!.longitude);
    await act(() => client.refetchQueries({ queryKey: ["checkout", "quote"] }));
    await user.click(await screen.findByRole("button", { name: "Change delivery time" }));
    const heading = screen.getByRole("heading", { name: /Step 1 of 4: Delivery address/ });
    await waitFor(() => expect(heading).toHaveAccessibleDescription(/no longer inside its delivery area/));
    await user.click(screen.getByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 1 of 4: Delivery address/ })).toHaveFocus());
    expect(screen.getByRole("heading", { name: /Step 1 of 4: Delivery address/ })).toHaveAccessibleDescription(/no longer inside its delivery area/);
  });

  it("after the quote's outside-zone answer, a returning connection does not reload it and close a half-filled new address (review L2)", async () => {
    signIn();
    addToBasket();
    const moved = saveAddress("kilimani");
    mockCheckout().checkout.checkoutHooks.movePin(moved.id, PINS.kiambu!.latitude, PINS.kiambu!.longitude);
    const user = userEvent.setup();
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 1 of 4: Delivery address/ })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Add a new address" }));
    await user.type(screen.getByLabelText("Address for the rider"), "Plot 3");
    // A mobile connection: the quote takes a moment (then the usual mock answers).
    server.use(http.post("*/api/v1/delivery/quote", async () => void (await delay(150))));
    act(() => onlineManager.setOnline(false));
    act(() => onlineManager.setOnline(true));
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(screen.getByLabelText("Address for the rider")).toHaveValue("Plot 3");
  });

  it("changing the address later clears the slot that depended on it", async () => {
    signIn();
    addToBasket();
    saveAddress("ruaka", PINS.kiambu);
    const user = userEvent.setup();
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    const radios = await screen.findAllByRole("radio");
    await user.click(radios.find((r) => !(r as HTMLInputElement).disabled)!);
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    await user.click(screen.getByRole("button", { name: "Change delivery address" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: /Step 1 of 4/ })).toHaveFocus());
    expect(screen.queryByText(/to 12:00|to 5:00/)).not.toBeInTheDocument();
  });
});

describe("OrderDetail", () => {
  function placeOrder(timing: "pay_now" | "pay_on_delivery"): Order {
    signIn();
    addToBasket();
    const address = saveAddress();
    const quote = quoteFor(address);
    const answer = mockCheckout().checkout.placeOrder(SID, crypto.randomUUID(), { address: address.id, payment_timing: timing, slot: null, expected_total_kes: quote.total_kes });
    expect(answer.status).toBe(201);
    return answer.body as Order;
  }

  it("confirmation: thanks, the reference, the hold while waiting for payment, and the history in plain words", async () => {
    const order = placeOrder("pay_now");
    const { container } = renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    const heading = await screen.findByRole("heading", { level: 1, name: "Thank you! Your order is placed" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getAllByText(order.reference).length).toBeGreaterThan(0);
    expect(screen.getByText("We’re holding your items while you pay.")).toBeVisible();
    expect(await screen.findByText(/Time left to pay: about 30 minutes \(until /)).toBeVisible(); // F1 pay panel
    expect(within(screen.getByRole("region", { name: "Order progress" })).getByText("Waiting for payment")).toBeVisible();
    const violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  it("no countdown once the order moves on; each change appears in the history", async () => {
    const order = placeOrder("pay_now");
    mockCheckout().checkout.checkoutHooks.setOrderStatus(order.reference, "expired");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    // ?placed=1 on an order that is no longer live shows the plain title, not "Thank you".
    expect(await screen.findByRole("heading", { level: 1, name: `Order ${order.reference}` })).toBeVisible();
    expect(screen.queryByText(/We’re holding your items/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Not paid in time").length).toBeGreaterThanOrEqual(2); // badge and history
  });

  it("someone else's order, or an unknown reference, is not found", async () => {
    signIn();
    renderWithQuery(<OrderDetail reference="SF-ZZZZZZZZ" justPlaced={false} />);
    expect(await screen.findByRole("heading", { level: 1, name: "We couldn’t find that order" })).toBeVisible();
  });
});

describe("AddressStep", () => {
  it("lists saved addresses newest first; asks for a choice; continues with the chosen one", async () => {
    signIn();
    saveAddress("kilimani");
    const ruaka = saveAddress("ruaka", PINS.kiambu);
    const onContinue = vi.fn();
    const user = userEvent.setup();
    renderWithQuery(<AddressStep zones={zones} basketZone={null} selected={null} notice={null} onContinue={onContinue} />);
    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(screen.getAllByText(/Delivery area:/)[0]).toHaveTextContent("Ruaka");
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    expect(onContinue).not.toHaveBeenCalled();
    expect(radios[0]).toHaveFocus();
    expect(screen.getByRole("group", { name: "Your saved addresses" })).toHaveAccessibleDescription("Choose an address, or add a new one.");
    await user.click(radios[0]!);
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ id: ruaka.id }));
  });

  it("Add a new address opens the form, which can be cancelled; saving continues with the new address", async () => {
    signIn();
    saveAddress("kilimani");
    const onContinue = vi.fn();
    const user = userEvent.setup();
    renderWithQuery(<AddressStep zones={zones} basketZone="kilimani" selected={null} notice="We don’t deliver there now." onContinue={onContinue} />);
    expect(await screen.findByText("We don’t deliver there now.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add a new address" }));
    expect(await screen.findByRole("form", { name: "New delivery address" })).toBeVisible();
    // Focus lands on the form's heading, also now that the form loads on demand (D-102).
    await waitFor(() => expect(screen.getByRole("heading", { name: "New delivery address" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a new address" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Add a new address" }));
    await user.type(await screen.findByLabelText("Address for the rider"), "Plot 9");
    await user.click(await mapButton(user, "Pin in nairobi"));
    await user.click(screen.getByRole("checkbox", { name: "The pin is where the rider should come." }));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ address_text: "Plot 9" })));
  });

  it("a failed read offers Try again", async () => {
    signIn();
    server.use(http.get("*/api/v1/addresses", () => HttpResponse.json({ type: "about:blank", title: "x", status: 500, detail: "x", code: "server_error", errors: [] }, { status: 500 })));
    renderWithQuery(<AddressStep zones={zones} basketZone={null} selected={null} notice={null} onContinue={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "We couldn’t load your addresses" })).toBeVisible();
  });
});

describe("Signed out while checkout loads (KI-049, I-12)", () => {
  const signedOut = () => HttpResponse.json({ type: "about:blank", title: "x", status: 401, detail: "x", code: "not_authenticated", errors: [] }, { status: 401, headers: { "Content-Type": "application/problem+json" } });

  it("addresses answer 401: says to sign in again, with a link back to checkout, no Try again", async () => {
    signIn();
    server.use(http.get("*/api/v1/addresses", signedOut));
    renderWithQuery(<AddressStep zones={zones} basketZone={null} selected={null} notice={null} onContinue={vi.fn()} />);
    expect(await screen.findByRole("heading", { name: "You’ve been signed out" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheckout");
    expect(screen.getByText(/Your basket is kept\. Sign in again to finish your order\./)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("the delivery check answers 401: the same", async () => {
    signIn();
    addToBasket();
    saveAddress("kilimani");
    server.use(http.post("*/api/v1/delivery/quote", signedOut));
    const user = userEvent.setup();
    renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    expect(await screen.findByRole("heading", { name: "You’ve been signed out" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Fcheckout");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("Order list and sign-in gate", () => {
  it("signed out: the gate asks to sign in with a return path", async () => {
    renderWithQuery(
      <SignInGate path="/orders" what="your orders" headingLevel={1}>
        <p>secret</p>
      </SignInGate>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Sign in to see your orders" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Forders");
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
  });

  it("no orders yet: links to the shop", async () => {
    signIn();
    renderWithQuery(
      <SignInGate path="/orders" what="your orders">
        <OrderList />
      </SignInGate>,
    );
    expect(await screen.findByRole("heading", { name: "No orders yet" })).toBeVisible();
  });

  it("lists orders newest first with status, items and total; pages through them", async () => {
    signIn();
    mockStore().setStock("sukuma-wiki", 1000);
    mockCheckout().checkout.checkoutHooks.setMaxOpenOrders(100);
    for (let i = 0; i < 25; i += 1) {
      addToBasket();
      const address = i === 0 ? saveAddress() : (mockCheckout().checkout.listAddresses(SID).body as Address[])[0]!;
      const quote = quoteFor(address);
      expect(mockCheckout().checkout.placeOrder(SID, crypto.randomUUID(), { address: address.id, payment_timing: "pay_on_delivery", slot: null, expected_total_kes: quote.total_kes }).status).toBe(201);
    }
    const user = userEvent.setup();
    renderWithQuery(<OrderList />);
    const links = await screen.findAllByRole("link", { name: /Order SF-/ });
    expect(links).toHaveLength(24);
    expect(links[0]).toHaveTextContent(/1 item · KES/);
    expect(screen.getByRole("button", { name: "Newer orders" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "Newer orders" })); // stays on page 1
    await user.click(screen.getByRole("button", { name: "Older orders" }));
    await waitFor(() => expect(screen.getAllByRole("link", { name: /Order SF-/ })).toHaveLength(1));
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Older orders" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "Newer orders" }));
    await waitFor(() => expect(screen.getAllByRole("link", { name: /Order SF-/ })).toHaveLength(24));
  });
});

describe("checkout API calls not used by the screens yet", () => {
  it("edit and remove a saved address (C-3, C-4)", async () => {
    signIn();
    const address = saveAddress();
    const { updateAddress, deleteAddress, listAddresses } = await import("@/features/checkout/checkout-api");
    await expect(updateAddress(address.id, { landmark: "Blue gate" })).resolves.toMatchObject({ landmark: "Blue gate" });
    await deleteAddress(address.id);
    await expect(listAddresses()).resolves.toEqual([]);
  });
});

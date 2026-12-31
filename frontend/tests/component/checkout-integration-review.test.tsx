import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AddressForm } from "@/components/checkout/address-form";
import { AddressStep } from "@/components/checkout/address-step";
import { CheckoutFlow } from "@/components/checkout/checkout-flow";
import { OrderDetail } from "@/components/orders/order-detail";
import type { PinPoint, PinSource } from "@/components/checkout/maps/address-picker";
import { navigateFully } from "@/features/authentication/full-navigation";
import { SESSION_QUERY_KEY } from "@/features/authentication/session-query";
import { BASKET_QUERY_KEY } from "@/features/cart/basket-query";
import { mapZones } from "@/features/catalogue/mappers";
import { deliveryZones } from "@/mocks/fixtures/catalogue";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout, mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { mapButton } from "../support/map";
import { renderWithQuery, setCsrfCookie } from "../support/render";

/**
 * Phase 6 integration review: what checkout says and keeps when the answer to
 * "Place order" is lost, when the connection comes back, when someone else
 * signs in, and where keyboard focus goes. Each test failed before its fix.
 */

vi.mock("@/features/authentication/full-navigation", () => ({ navigateFully: vi.fn() }));
vi.mock("@/config/public-env", async (original) => ({ ...(await original<typeof import("@/config/public-env")>()), googleMapsApiKey: "test-key" }));
vi.mock("@/components/checkout/maps/address-picker", () => ({
  default: ({ onPinChange }: { onPinChange: (pin: PinPoint, source: PinSource) => void }) => (
    <button type="button" onClick={() => onPinChange({ latitude: "-1.292100", longitude: "36.782100" }, "search")}>
      Pin in nairobi
    </button>
  ),
}));

const problem = (status: number, code: string) => ({ type: "about:blank", title: "x", status, detail: "x", code, errors: [] });
const zones = mapZones(deliveryZones);
const SID = "msw";

function signIn() {
  mockStore().requestCode(SID, { phone: "+254700000123" }, "token");
  mockStore().confirmCode(SID, { code: MOCK_SMS_CODE });
}
function saveAddress(label = "") {
  const answer = mockCheckout().checkout.createAddress(SID, { label, address_text: "Green Court, Apt 4B", zone: "kilimani", pin_confirmed: true, latitude: "-1.292100", longitude: "36.782100" });
  expect(answer.status).toBe(201);
}
function startCheckout() {
  signIn();
  expect(mockStore().addLine(SID, { product: "sukuma-wiki", quantity: 2 }).status).toBe(200);
  saveAddress();
}
const flow = () => renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_on_delivery"]} holdMinutes={30} />);

async function toReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
  await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
  await user.click(await screen.findByRole("button", { name: "Continue to payment" }));
  await user.click(await screen.findByRole("radio", { name: /Pay on delivery/ }));
  await user.click(screen.getByRole("button", { name: "Review your order" }));
  await screen.findByRole("button", { name: "Place order" }); // the step loads on demand (D-102)
}

beforeEach(() => {
  setCsrfCookie();
  vi.mocked(navigateFully).mockReset();
});

describe("Place order when the answer is lost", () => {
  it("keeps the review step and the key when the basket is read again and is empty (the order was placed)", async () => {
    startCheckout();
    let lose = true;
    const keys: string[] = [];
    server.use(
      http.post("*/api/v1/orders", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key")!);
        if (!lose) return undefined; // the mock replays the original order (200)
        mockCheckout().checkout.placeOrder(SID, request.headers.get("Idempotency-Key"), await request.clone().json());
        return HttpResponse.error();
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { client } = flow();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await toReview(user);
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(await screen.findByText("We couldn’t confirm your order")).toBeVisible();
      // Returning to the tab reads the basket again: the order emptied it.
      await act(() => client.refetchQueries({ queryKey: BASKET_QUERY_KEY }));
      expect(screen.queryByText("Your basket is empty")).not.toBeInTheDocument();
      expect(screen.getByText("We couldn’t confirm your order")).toBeVisible();
      expect(screen.getByRole("link", { name: "See your orders" })).toHaveAttribute("href", "/orders");
      lose = false;
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await waitFor(() => expect(navigateFully).toHaveBeenCalledWith(expect.stringMatching(/^\/orders\/SF-.*placed=1$/)));
      expect(new Set(keys).size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [429, "rate_limited"],
    [401, "not_authenticated"],
    [403, "permission_denied"],
  ])("a %i after an unanswered send never says nothing was ordered, and keeps the key", async (status, code) => {
    startCheckout();
    let calls = 0;
    const keys: string[] = [];
    server.use(
      http.post("*/api/v1/orders", ({ request }) => {
        calls += 1;
        keys.push(request.headers.get("Idempotency-Key")!);
        if (calls === 1) return HttpResponse.error();
        return HttpResponse.json(problem(status, code), { status, headers: { "Content-Type": "application/problem+json" } });
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      flow();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await toReview(user);
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(await screen.findByText("We couldn’t confirm your order")).toBeVisible();
      expect(screen.queryByText(/Nothing has been ordered/)).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(calls).toBeGreaterThanOrEqual(3);
      expect(new Set(keys).size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("changing a choice after an unanswered send: a 429 or a sign-out still never says nothing was ordered", async () => {
    startCheckout();
    let lost = true;
    server.use(
      http.post("*/api/v1/orders", async ({ request }) => {
        if (!lost) return HttpResponse.json(problem(429, "rate_limited"), { status: 429, headers: { "Content-Type": "application/problem+json" } });
        mockCheckout().checkout.placeOrder(SID, request.headers.get("Idempotency-Key"), await request.clone().json());
        return HttpResponse.error();
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { client } = renderWithQuery(<CheckoutFlow zones={zones} paymentOptions={["pay_now", "pay_on_delivery"]} holdMinutes={30} />);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await toReview(user);
      await user.click(screen.getByRole("button", { name: "Place order" }));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(await screen.findByText("We couldn’t confirm your order")).toBeVisible();
      lost = false;
      await user.click(screen.getByRole("button", { name: "Change payment" }));
      await user.click(screen.getByRole("radio", { name: /Pay now/ }));
      await user.click(screen.getByRole("button", { name: "Review your order" }));
      await user.click(screen.getByRole("button", { name: "Place order" }));
      expect(await screen.findByText(/Look in your orders before you try again/)).toBeVisible();
      expect(screen.queryByText(/Nothing has been ordered/)).not.toBeInTheDocument();
      act(() => client.setQueryData(SESSION_QUERY_KEY, null)); // the session has ended
      expect(await screen.findByText(/Your last order may have gone through/)).toBeVisible();
      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?next=%2Forders");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a 429 on a first, answered send still says nothing was ordered", async () => {
    startCheckout();
    server.use(http.post("*/api/v1/orders", () => HttpResponse.json(problem(429, "rate_limited"), { status: 429, headers: { "Content-Type": "application/problem+json" } })));
    const user = userEvent.setup();
    flow();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByText("Nothing has been ordered.")).toBeVisible();
  });

  it("the empty basket page points to the orders (for example after a reload while placing)", async () => {
    signIn();
    flow();
    expect(await screen.findByText("Your basket is empty")).toBeVisible();
    expect(screen.getByRole("link", { name: "See your orders" })).toHaveAttribute("href", "/orders");
  });
});

describe("Connection and people changing", () => {
  it("a returning connection does not reset the review step", async () => {
    startCheckout();
    let quotes = 0;
    server.use(http.post("*/api/v1/delivery/quote", () => void (quotes += 1)));
    const user = userEvent.setup();
    flow();
    await toReview(user);
    server.use(http.post("*/api/v1/orders", () => HttpResponse.json(problem(429, "rate_limited"), { status: 429, headers: { "Content-Type": "application/problem+json" } })));
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByText("Nothing has been ordered.")).toBeVisible();
    const before = quotes;
    act(() => onlineManager.setOnline(false));
    act(() => onlineManager.setOnline(true));
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(quotes).toBe(before);
    expect(screen.getByText("Nothing has been ordered.")).toBeVisible();
  });

  it("on a shared phone, the next customer never sees the last one's address", async () => {
    startCheckout();
    const user = userEvent.setup();
    const { client } = flow();
    await user.click(await screen.findByRole("radio", { name: /Green Court/ }));
    await user.click(screen.getByRole("button", { name: "Deliver to this address" }));
    await screen.findByRole("button", { name: "Continue to payment" });
    expect(screen.getByText(/Green Court/)).toBeVisible();
    act(() => client.setQueryData(SESSION_QUERY_KEY, null)); // another tab signed out
    expect(await screen.findByText("Sign in to check out")).toBeVisible();
    act(() => client.setQueryData(SESSION_QUERY_KEY, { id: 999, display: "+2547*****999" })); // someone else signed in
    await screen.findByRole("heading", { name: /Step 1 of 4/ });
    expect(screen.queryByText(/Green Court.*\(Kilimani\)/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Step 1 of 4: Delivery address$/ }).closest("li")).toHaveAttribute("aria-current", "step");
  });
});

describe("Keyboard focus", () => {
  it("only the pin is missing, map closed: focus goes to the map button, which reads the message (F0 review L1)", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Plot 3");
    await user.click(screen.getByRole("button", { name: "Save address" }));
    const open = screen.getByRole("button", { name: "Set the pin on the map" });
    await waitFor(() => expect(open).toHaveFocus());
    expect(open).toHaveAccessibleDescription(/Place the pin on the map where we should deliver\./);
  });

  it("only the pin is missing, map open: the first press moves focus to the pin message", async () => {
    signIn();
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Plot 3");
    await mapButton(user, "Pin in nairobi"); // opens the map, no pin yet
    await user.click(screen.getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(screen.getByText("Place the pin on the map where we should deliver.")).toHaveFocus());
  });

  it("Place order keeps focus while it is being sent and after a problem", async () => {
    startCheckout();
    let answer = () => {};
    server.use(
      http.post("*/api/v1/orders", async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return HttpResponse.json(problem(429, "rate_limited"), { status: 429, headers: { "Content-Type": "application/problem+json" } });
      }),
    );
    const user = userEvent.setup();
    flow();
    await toReview(user);
    await user.click(screen.getByRole("button", { name: "Place order" }));
    const busy = await screen.findByRole("button", { name: "Placing your order…" });
    expect(busy).toBeEnabled(); // a natively disabled button drops focus in browsers
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy).toHaveFocus();
    answer();
    expect(await screen.findByRole("button", { name: "Place order" })).toHaveFocus();
  });

  it("opening the new-address form focuses its heading; Cancel returns to the button", async () => {
    signIn();
    saveAddress();
    const user = userEvent.setup();
    renderWithQuery(<AddressStep zones={zones} basketZone={null} selected={null} notice={null} onContinue={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "Add a new address" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "New delivery address" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Add a new address" })).toHaveFocus();
  });
});

describe("Words that match what the shop can do", () => {
  it("a pay-now order whose time has ended (the server gives no details any more) no longer says the items are held", async () => {
    startCheckout();
    const address = (mockCheckout().checkout.listAddresses(SID).body as { id: string }[])[0]!;
    const quote = mockCheckout().checkout.quote(SID, { address: address.id }).body as { total_kes: number };
    const placed = mockCheckout().checkout.placeOrder(SID, crypto.randomUUID(), { address: address.id, payment_timing: "pay_now", slot: null, expected_total_kes: quote.total_kes }).body as { reference: string };
    server.use(
      http.get("*/api/v1/orders/:reference", async () => {
        const order = mockCheckout().checkout.getOrder(SID, placed.reference).body as object;
        // As the server answers after the end: still awaiting payment until its next check, no payment details.
        return HttpResponse.json(
          { ...order, reserved_until: new Date(Date.now() - 60_000).toISOString(), payment_instructions: null },
          { headers: { Date: new Date().toUTCString() } }, // the server's time, as every real answer carries
        );
      }),
    );
    renderWithQuery(<OrderDetail reference={placed.reference} justPlaced />);
    expect(await screen.findByRole("heading", { name: "The time to pay has ended" })).toBeVisible();
    expect(screen.queryByText(/holding your items/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Thank you/)).not.toBeInTheDocument();
  });

  it("at the address limit, the customer is not told to remove an address (no screen does that yet)", async () => {
    signIn();
    server.use(http.post("*/api/v1/addresses", () => HttpResponse.json(problem(409, "address_limit"), { status: 409, headers: { "Content-Type": "application/problem+json" } })));
    const user = userEvent.setup();
    renderWithQuery(<AddressForm zones={zones} initialZone="kilimani" onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText("Address for the rider"), "Plot 3");
    await user.click(await mapButton(user, "Pin in nairobi"));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Save address" }));
    expect(await screen.findByText("You already have 20 saved addresses.")).toBeVisible();
    expect(screen.queryByText(/Remove one/)).not.toBeInTheDocument();
    expect(screen.getByText(/choose one of your saved addresses/)).toBeVisible();
  });
});

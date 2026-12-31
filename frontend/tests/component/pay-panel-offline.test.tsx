import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OrderDetail } from "@/components/orders/order-detail";
import type { Order } from "@/features/checkout/checkout-api";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout, mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { renderWithQuery, setCsrfCookie } from "../support/render";

vi.mock("@/features/payments/send-code", () => {
  throw new Error("chunk failed to load");
});

/**
 * F1 pay panel (the sending code fails to download) on the order page, against the payment mock of contract v0.5.0
 * (checked in tests/contract/payment-mock.contract.test.ts). The real backend's
 * payment endpoint answers 501 until B1, so these prove the screen against the
 * contract, not against Django. Staff decisions are played with the mock's hooks.
 */
const SID = "msw";

function placeOrder(timing: "pay_now" | "pay_on_delivery"): Order {
  mockStore().requestCode(SID, { phone: "+254700000123" }, "token");
  mockStore().confirmCode(SID, { code: MOCK_SMS_CODE });
  expect(mockStore().addLine(SID, { product: "sukuma-wiki", quantity: 1 }).status).toBe(200);
  const address = mockCheckout().checkout.createAddress(SID, { address_text: "Green Court", zone: "kilimani", pin_confirmed: true, latitude: "-1.292100", longitude: "36.782100" }).body as { id: string };
  const quote = mockCheckout().checkout.quote(SID, { address: address.id }).body as { total_kes: number };
  const answer = mockCheckout().checkout.placeOrder(SID, crypto.randomUUID(), { address: address.id, payment_timing: timing, slot: null, expected_total_kes: quote.total_kes });
  expect(answer.status).toBe(201);
  return answer.body as Order;
}

/** The code field opens from a button (its code downloads then, D-102 / D-108); it takes focus. */
async function openCodeField(user: ReturnType<typeof userEvent.setup>, name: RegExp = /enter the M-Pesa code/) {
  await user.click(await screen.findByRole("button", { name }));
  const field = await screen.findByLabelText("M-Pesa code");
  await waitFor(() => expect(field).toHaveFocus());
  return field;
}

beforeEach(() => setCsrfCookie());

describe("Pay panel: the sending code doesn't download", () => {
  it("says the code wasn't sent and to try again; nothing reached the server", async () => {
    const order = placeOrder("pay_now");
    let sent = 0;
    server.events.on("request:start", ({ request }) => {
      if (request.method === "POST" && request.url.endsWith("/payments")) sent += 1;
    });
    const user = userEvent.setup();
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    await user.type(await openCodeField(user), "TEST1234AB");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t send your code. Check your connection and try again.");
    expect(sent).toBe(0);
    server.events.removeAllListeners();
  });
});

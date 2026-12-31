import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { focusManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OrderDetail } from "@/components/orders/order-detail";
import type { Order } from "@/features/checkout/checkout-api";
import { orderRefreshMs } from "@/features/checkout/checkout-queries";
import { noteServerDate } from "@/features/payments/server-clock";
import { MOCK_POCHI } from "@/mocks/fixtures/checkout";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockCheckout, mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { axeViolations, describeViolations } from "../support/axe";
import { renderWithQuery, setCsrfCookie } from "../support/render";

/**
 * F1 pay panel on the order page, against the payment mock of contract v0.5.0
 * (checked in tests/contract/payment-mock.contract.test.ts). The real backend's
 * payment endpoint answers 501 until B1, so these prove the screen against the
 * contract, not against Django. Staff decisions are played with the mock's hooks.
 */
const SID = "msw";
const hooks = () => mockCheckout().checkout.checkoutHooks;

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

/** Sends a code through the mock as the customer would (a made-up code). */
function sendThroughMock(reference: string, code: string) {
  expect(mockCheckout().checkout.submitPayment(SID, reference, crypto.randomUUID(), { mpesa_code: code }).status).toBe(201);
}

const pageText = () => document.body.textContent ?? "";
const NEVER = [/haven.t been charged/i, /number it came from/i, /number the payment came from/i];
function noForbiddenWords() {
  for (const words of NEVER) expect(pageText()).not.toMatch(words);
}

/** The code field opens from a button (its code downloads then, D-102 / D-108); it takes focus. */
async function openCodeField(user: ReturnType<typeof userEvent.setup>, name: RegExp = /enter the M-Pesa code/) {
  await user.click(await screen.findByRole("button", { name }));
  const field = await screen.findByLabelText("M-Pesa code");
  await waitFor(() => expect(field).toHaveFocus());
  return field;
}

beforeEach(() => setCsrfCookie());
afterEach(() => {
  vi.restoreAllMocks();
  noteServerDate(new Date().toUTCString()); // the server-clock difference is per tab: reset it between tests
});

describe("Pay panel: paying now", () => {
  it("shows the Pochi number and name, the exact amount, the order number, time left and 'M-Pesa charges may apply'", async () => {
    const order = placeOrder("pay_now");
    const { container } = renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    const panel = await screen.findByRole("region", { name: "Pay with M-Pesa" });
    expect(within(panel).getByText(MOCK_POCHI.number)).toBeVisible();
    expect(within(panel).getByText(MOCK_POCHI.name)).toBeVisible();
    expect(within(panel).getByText(`KES ${order.totals.total_kes.toLocaleString("en-KE")}`)).toBeVisible();
    expect(within(panel).getByText(order.reference)).toBeVisible();
    expect(within(panel).getByText(/Time left to pay: about 30 minutes \(until /)).toBeVisible();
    expect(within(panel).getByText("M-Pesa charges may apply.")).toBeVisible();
    expect(within(panel).getByRole("button", { name: "I’ve paid: enter the M-Pesa code" })).toBeVisible();
    noForbiddenWords();
    let violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
    const field = await openCodeField(userEvent.setup());
    expect(field).toHaveAccessibleDescription(/10 letters and numbers at the start of your M-Pesa message/);
    violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  it("copy buttons copy the plain value and say 'Copied'; if the browser refuses, they say how to copy", async () => {
    const order = placeOrder("pay_now");
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    await user.click(await screen.findByRole("button", { name: "Copy the amount" }));
    expect(write).toHaveBeenCalledWith(String(order.totals.total_kes));
    expect(await screen.findByText("Copied")).toBeVisible();
    write.mockRejectedValueOnce(new Error("denied"));
    await user.click(screen.getByRole("button", { name: "Copy the Pochi number" }));
    expect(await screen.findByText("Couldn’t copy: select it and copy it yourself")).toBeVisible();
  });

  it("a wrong code format is caught before sending: message on the field, focus on it, nothing sent", async () => {
    const order = placeOrder("pay_now");
    const user = userEvent.setup();
    let sent = 0;
    server.use(http.post("*/api/v1/orders/:reference/payments", () => void (sent += 1)));
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    const field = await openCodeField(user);
    await user.type(field, "TEST123");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(screen.getByText("The M-Pesa code has 10 letters and numbers. Check your M-Pesa message.")).toBeVisible();
    await waitFor(() => expect(field).toHaveFocus());
    expect(sent).toBe(0);
  });

  it("sending a code: cleaned, sent once with an Idempotency-Key; then 'We're checking your payment' takes focus", async () => {
    const order = placeOrder("pay_now");
    const user = userEvent.setup();
    const seen: { key: string | null; body: unknown }[] = [];
    server.events.on("request:start", async ({ request }) => {
      if (request.method === "POST" && request.url.endsWith("/payments")) seen.push({ key: request.headers.get("Idempotency-Key"), body: await request.clone().json() });
    });
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    await user.type(await openCodeField(user), " test 1234 ab ");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    const heading = await screen.findByRole("heading", { name: "We’re checking your payment" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText(/This page updates by itself/)).toBeVisible();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0]!.body).toEqual({ mpesa_code: "TEST1234AB" });
    server.events.removeAllListeners();
  });

  it("a lost answer never says 'not paid': it says we're checking, and 'Send it again' repeats the same key", async () => {
    const order = placeOrder("pay_now");
    const user = userEvent.setup();
    const keys: (string | null)[] = [];
    let fail = true;
    server.use(
      http.post("*/api/v1/orders/:reference/payments", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return fail ? HttpResponse.error() : undefined;
      }),
    );
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    await user.type(await openCodeField(user), "TEST1234AB");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("We’re checking your code", {}, { timeout: 8000 })).toBeVisible();
    expect(screen.getByText(/Sending the same code again is safe/)).toBeVisible();
    expect(pageText()).not.toMatch(/not paid|haven.t paid/i);
    expect(new Set(keys).size).toBe(1); // three tries (two automatic retries), one key
    fail = false;
    await user.click(screen.getByRole("button", { name: "Send it again" }));
    expect(await screen.findByRole("heading", { name: "We’re checking your payment" })).toBeVisible();
    expect(new Set(keys).size).toBe(1);
  }, 15_000);

  it("a code being typed survives the time running out; the field is not focused again by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const order = placeOrder("pay_now");
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
      const field = await openCodeField(user);
      await user.type(field, "TEST12");
      await user.click(screen.getByRole("heading", { name: "Pay with M-Pesa" })); // focus leaves the field
      // 30 minutes pass; just after the end the page asks the server, which says the time is over.
      await vi.advanceTimersByTimeAsync(Date.parse(String(order.reserved_until)) - Date.now() + 16_000);
      expect(await screen.findByRole("heading", { name: "The time to pay has ended" })).toBeVisible();
      const after = screen.getByLabelText("M-Pesa code");
      expect(after).toHaveValue("TEST12");
      expect(after).not.toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("staff could not find the code: back to waiting, 'We couldn't find that payment', and the tries left", async () => {
    const order = placeOrder("pay_now");
    sendThroughMock(order.reference, "TEST0000A1");
    hooks().decidePayment(order.reference, "not_found");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    const panel = await screen.findByRole("region", { name: "We couldn’t find that payment" });
    expect(within(panel).getByText("Check the code in your M-Pesa message and send it again. You can send 2 more codes.")).toBeVisible();
    expect(within(panel).getByText(MOCK_POCHI.number)).toBeVisible();
  });

  it("refusals in plain words: a code already used, and the endpoint not built yet (501)", async () => {
    const order = placeOrder("pay_now");
    const other = placeOrder("pay_now");
    sendThroughMock(other.reference, "TEST0000B2");
    const user = userEvent.setup();
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    await user.type(await openCodeField(user), "TEST0000B2");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code has already been used. Check the code in your M-Pesa message. If you think this is wrong, please contact us.");
    expect(pageText()).not.toContain(other.reference); // never says whose order
    hooks().setPaymentsBuilt(false);
    await user.clear(screen.getByLabelText("M-Pesa code"));
    await user.type(screen.getByLabelText("M-Pesa code"), "TEST0000C3");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can’t send M-Pesa codes here yet. Please try again later.");
  });

  it("a phone clock one hour fast: the details stay and the time left follows the server (KI-054)", async () => {
    const order = placeOrder("pay_now");
    const serverTime = Date.now();
    hooks().setClock(() => new Date(serverTime)); // the server's clock stays right (it runs in this process here)
    server.use(
      http.get("*/api/v1/orders/:reference", ({ params }) =>
        HttpResponse.json(mockCheckout().checkout.getOrder(SID, String(params.reference)).body as object, {
          headers: { Date: new Date(serverTime).toUTCString() },
        }),
      ),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
    try {
      vi.setSystemTime(serverTime + 60 * 60_000); // the phone: one hour ahead
      renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
      const panel = await screen.findByRole("region", { name: "Pay with M-Pesa" });
      expect(within(panel).getByText(MOCK_POCHI.number)).toBeVisible();
      expect(within(panel).getByText(/Time left to pay: about 30 minutes \(until /)).toBeVisible();
      expect(screen.queryByText(/time to pay has ended/i)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a refresh that fails keeps the payment details on screen and says so (a weak network after leaving for M-Pesa)", async () => {
    const order = placeOrder("pay_now");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    expect(await screen.findByText(MOCK_POCHI.number)).toBeVisible();
    server.use(http.get("*/api/v1/orders/:reference", () => HttpResponse.json({ type: "about:blank", title: "Unavailable", status: 503, code: "service_unavailable" }, { status: 503, headers: { "Content-Type": "application/problem+json" } })));
    focusManager.setFocused(false);
    focusManager.setFocused(true); // back from the M-Pesa app: the page asks again, and the answer fails
    // Two automatic retries first (about 3 s), then the notice.
    expect(await screen.findByText(/We couldn’t refresh this order/, {}, { timeout: 8_000 })).toBeVisible();
    expect(screen.getByText(MOCK_POCHI.number)).toBeVisible();
    focusManager.setFocused(undefined);
  }, 15_000);

  it("a slow phone clock (one hour behind): the time left still follows the server", async () => {
    const order = placeOrder("pay_now");
    const serverTime = Date.now();
    hooks().setClock(() => new Date(serverTime));
    server.use(
      http.get("*/api/v1/orders/:reference", ({ params }) =>
        HttpResponse.json(mockCheckout().checkout.getOrder(SID, String(params.reference)).body as object, { headers: { Date: new Date(serverTime).toUTCString() } }),
      ),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
    try {
      vi.setSystemTime(serverTime - 60 * 60_000);
      renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
      expect(await screen.findByText(/Time left to pay: about 30 minutes \(until /)).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("no Pochi number set: says payment details aren't available, never shows a made-up number", async () => {
    const order = placeOrder("pay_now");
    hooks().setPochi(null);
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    expect(await screen.findByRole("heading", { name: "Payment details aren’t available right now" })).toBeVisible();
    expect(screen.queryByText(MOCK_POCHI.number)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("M-Pesa code")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /enter the M-Pesa code/ })).not.toBeInTheDocument();
  });
});

describe("Pay panel: after paying, refunds and ended orders", () => {
  it("paid: 'Payment received' and the order is confirmed", async () => {
    const order = placeOrder("pay_now");
    sendThroughMock(order.reference, "TEST0000D4");
    hooks().decidePayment(order.reference, "found");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    expect(await screen.findByRole("heading", { name: "Payment received" })).toBeVisible();
    expect(screen.getByText("Thank you. Your order is confirmed.")).toBeVisible();
    noForbiddenWords();
  });

  it("paid twice (a refund is due on a confirmed order): both facts, nothing says cancelled", async () => {
    const order = placeOrder("pay_now");
    sendThroughMock(order.reference, "TEST0000E5");
    hooks().decidePayment(order.reference, "found");
    server.use(
      http.get("*/api/v1/orders/:reference", () => {
        const now = mockCheckout().checkout.getOrder(SID, order.reference).body as Order;
        const extra = { mpesa_code: "TEST0000F6", status: "refund_due" as const, submitted_at: now.placed_at, decided_at: now.placed_at };
        return HttpResponse.json({ ...now, payment_status: "refund_due", payments: [extra, ...now.payments] });
      }),
    );
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    expect(await screen.findByRole("heading", { name: "Payment received" })).toBeVisible();
    expect(screen.getByText("We received another payment for this order. We’ll send that money back.")).toBeVisible();
    expect(screen.getAllByText("Confirmed").length).toBeGreaterThan(0);
    expect(pageText()).not.toMatch(/cancel/i);
    noForbiddenWords();
  });

  it("the time ran out: says so, and a code can still be sent; it is checked as a late code", async () => {
    // Placed 31 minutes ago, so its 30-minute hold is already over.
    hooks().setClock(() => new Date(Date.now() - 31 * 60_000));
    const order = placeOrder("pay_now");
    hooks().setClock(() => new Date());
    const user = userEvent.setup();
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    expect(await screen.findByRole("heading", { name: "The time to pay has ended" })).toBeVisible();
    expect(screen.queryByText(/Thank you/)).not.toBeInTheDocument();
    await user.type(await openCodeField(user, /Already paid\? Enter the M-Pesa code/), "TEST0000G7");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("heading", { name: "We’re checking your code" })).toBeVisible();
    expect(screen.getByText("This order has ended, so it won’t be delivered. If your money reached us, we’ll send it back.")).toBeVisible();
    noForbiddenWords();
  });

  it("the third code not found cancelled it: says so; refund due and refund sent use the agreed words only", async () => {
    const order = placeOrder("pay_now");
    for (const code of ["TEST0000H1", "TEST0000H2", "TEST0000H3"]) {
      sendThroughMock(order.reference, code);
      hooks().decidePayment(order.reference, "not_found");
    }
    const { unmount } = renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    expect(await screen.findByRole("heading", { name: "We couldn’t find your payment" })).toBeVisible();
    noForbiddenWords();
    unmount();
    sendThroughMock(order.reference, "TEST0000H4"); // a late code
    hooks().decidePayment(order.reference, "found");
    const due = renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    expect(await screen.findByRole("heading", { name: "We’ll send your money back" })).toBeVisible();
    noForbiddenWords();
    due.unmount();
    hooks().decidePayment(order.reference, "refund_sent");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    expect(await screen.findByRole("heading", { name: "Your refund has been sent" })).toBeVisible();
    noForbiddenWords();
  });
});

describe("Pay on delivery", () => {
  it("an open order: pay when it arrives; no pay panel", async () => {
    const order = placeOrder("pay_on_delivery");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced />);
    expect(await screen.findByText(/Pay on delivery\. Pay when your order arrives\./)).toBeVisible();
    expect(screen.queryByRole("region", { name: /Pay with M-Pesa/ })).not.toBeInTheDocument();
  });

  it("cancelled before delivery with no codes: 'There's nothing to pay for this order.', never 'You haven't been charged'", async () => {
    const order = placeOrder("pay_on_delivery");
    hooks().decidePayment(order.reference, "cancel");
    renderWithQuery(<OrderDetail reference={order.reference} justPlaced={false} />);
    expect(await screen.findByText("There’s nothing to pay for this order.")).toBeVisible();
    expect(screen.getByText("This order was cancelled.")).toBeVisible();
    noForbiddenWords();
  });
});

describe("Refreshing while staff check (staff decisions are not pushed)", () => {
  const base = { status: "awaiting_payment", payments: [] } as unknown as Order;
  it("every 30 s while a code (or a late code) is being checked; otherwise no timer", () => {
    expect(orderRefreshMs({ ...base, status: "awaiting_verification" })).toBe(30_000);
    expect(orderRefreshMs({ ...base, status: "expired", payments: [{ status: "late" }] } as unknown as Order)).toBe(30_000);
    expect(orderRefreshMs(base)).toBe(false);
    expect(orderRefreshMs({ ...base, status: "confirmed" })).toBe(false);
    expect(orderRefreshMs(undefined)).toBe(false);
  });
});

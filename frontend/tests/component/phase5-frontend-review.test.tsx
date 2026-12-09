import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QuantityStepper } from "@/components/cart/quantity-stepper";
import { changeQuantityBy } from "@/features/cart/basket-actions";
import { BASKET_QUERY_KEY, type Basket } from "@/features/cart/basket-query";
import { BasketView } from "@/features/cart/basket-view";
import { LiveBasketButton } from "@/features/cart/live-basket-button";
import { announceBasket, currentNotice, dismissNotice, subscribe } from "@/features/cart/notice-store";
import { mapZones } from "@/features/catalogue/mappers";
import { useDeliveryArea } from "@/features/delivery/delivery-area-store";
import { deliveryZones } from "@/mocks/fixtures/catalogue";
import { mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { renderWithQuery, setCsrfCookie } from "../support/render";

/** Regression tests for the Phase 5 Frontend Reviewer's findings (FR-2 … FR-9). */

const zones = mapZones(deliveryZones);
const write = (path: string, body: object, method = "POST") =>
  fetch(new URL(path, document.baseURI), {
    method,
    headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
    body: JSON.stringify(body),
  });
const readBasket = async (): Promise<Basket> => (await fetch(new URL("/api/v1/basket", document.baseURI))).json();
const unavailable = () => HttpResponse.json({ type: "about:blank", title: "x", status: 503, detail: "x", code: "service_unavailable", errors: [] }, { status: 503 });

beforeEach(setCsrfCookie);
afterEach(() => onlineManager.setOnline(true));

describe("FR-2: a failed refresh keeps the basket on screen", () => {
  it("shows the lines and a Refresh note instead of replacing them with an error", async () => {
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    const { client } = renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByRole("group", { name: "Sukuma wiki bunch in your basket" })).toBeInTheDocument();
    server.use(http.get("*/api/v1/basket", unavailable));
    await act(() => client.refetchQueries({ queryKey: BASKET_QUERY_KEY }));
    expect(await screen.findByText(/We couldn’t refresh your basket/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Sukuma wiki bunch in your basket" })).toBeInTheDocument();
    expect(screen.queryByText("We couldn't load your basket")).toBeNull();
  });
});

describe("FR-7: offline before the first answer", () => {
  it("says the visitor is offline instead of loading for ever", async () => {
    onlineManager.setOnline(false);
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByText("You’re offline. Reconnect to see your basket.")).toBeInTheDocument();
  });
});

describe("FR-4: a zone that couldn't be sent is not treated as refused", () => {
  it("keeps the visitor's choice and sends it again after a temporary error", async () => {
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    await write("/api/v1/basket/zone", { zone: "kilimani" }, "PUT");
    let puts = 0;
    server.use(
      http.put("*/api/v1/basket/zone", () => {
        puts += 1;
        return puts === 1 ? unavailable() : undefined; // then the normal handler accepts it
      }),
    );
    function Picker() {
      const [slug, set] = useDeliveryArea();
      return (
        <>
          <button type="button" onClick={() => set("ruaka")}>
            choose Ruaka
          </button>
          <p>area: {slug ?? "none"}</p>
        </>
      );
    }
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <Picker />
      </>,
    );
    expect(await screen.findByText("area: kilimani")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
    await waitFor(() => expect(puts).toBe(1));
    expect(screen.getByText("area: ruaka")).toBeInTheDocument(); // not reverted
    await waitFor(() => expect(puts).toBe(2), { timeout: 8000 });
    await waitFor(async () => expect((await readBasket()).zone?.slug).toBe("ruaka"));
  }, 15_000);
});

describe("FR-8: quick presses all count", () => {
  it("two increments sent together end one higher each, not both at the same number", async () => {
    mockStore().setStock("sukuma-wiki", 50);
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    const client = new QueryClient();
    const basket = await readBasket();
    client.setQueryData(BASKET_QUERY_KEY, basket);
    const line = basket.lines[0]!; // the same, now-old line object for both presses (two cards)
    await Promise.all([changeQuantityBy(client, line, 1), changeQuantityBy(client, line, 1)]);
    expect((await readBasket()).lines[0]!.quantity).toBe(3);
  });

  it("a held Enter key on + counts once", () => {
    let presses = 0;
    renderWithQuery(<QuantityStepper quantity={2} itemName="Tomatoes" busy={false} onIncrease={() => (presses += 1)} onDecrease={() => undefined} />);
    const plus = screen.getByRole("button", { name: "One more Tomatoes" });
    expect(fireEvent.keyDown(plus, { key: "Enter", repeat: true })).toBe(false); // default prevented
    expect(fireEvent.keyDown(plus, { key: "Enter", repeat: false })).toBe(true);
    void presses;
  });
});

describe("FR-9: an error is not wiped out by later good news", () => {
  it("keeps the error and adds the news after it, until dismissed", async () => {
    announceBasket("Sold out right now: Tomatoes. Nothing was added.", "error");
    announceBasket("Added Sukuma wiki bunch.");
    await waitFor(() => expect(currentNotice()?.text).toBe("Sold out right now: Tomatoes. Nothing was added. Added Sukuma wiki bunch."));
    expect(currentNotice()?.tone).toBe("error");
    dismissNotice();
    announceBasket("Added Carrots.");
    await waitFor(() => expect(currentNotice()?.text).toBe("Added Carrots."));
  });
});

describe("Adversarial review fixes", () => {
  it("ADV-F-1/F-2: other tabs are told, with the event name only", async () => {
    const { onOtherTabs, tellOtherTabs } = await import("@/features/cart/basket-broadcast");
    const otherTab = new BroadcastChannel("sokofresh:basket");
    const heard: unknown[] = [];
    otherTab.onmessage = (event) => heard.push(event.data);
    tellOtherTabs("signed-out");
    await waitFor(() => expect(heard).toEqual(["signed-out"]));

    const received: string[] = [];
    const stop = onOtherTabs((event) => received.push(event));
    otherTab.postMessage("basket-changed");
    otherTab.postMessage({ sneaky: true }); // anything else is ignored
    await waitFor(() => expect(received).toEqual(["basket-changed"]));
    stop();
    otherTab.close();
  });

  it("ADV-F-3: precise wording for a line removed elsewhere and a refused area", async () => {
    const { ApiError } = await import("@/api/errors");
    const { basketErrorMessage } = await import("@/features/cart/basket-messages");
    const notFound = new ApiError({ status: 404, code: "not_found", title: "x" } as ConstructorParameters<typeof ApiError>[0]);
    expect(basketErrorMessage(notFound, "sukuma wiki bunch")).toBe("Sukuma wiki bunch is no longer in your basket. Your basket now shows what we have.");

    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    server.use(http.put("*/api/v1/basket/zone", unavailable));
    const { syncZone } = await import("@/features/cart/basket-actions");
    expect((await syncZone(new QueryClient(), "ruaka")).result).toBe("failed");
    await waitFor(() => expect(currentNotice()?.text).toMatch(/Your delivery area wasn't changed\.$/));
  });

  it("ADV-F-6: a changed price is also said, not only shown", async () => {
    const { priceChangeNote } = await import("@/features/cart/basket-messages");
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    const line = (await readBasket()).lines[0]!;
    const changed = { ...line, warnings: [{ code: "price_changed", previous_price_kes: 30, price_kes: 40, reason: null, available_quantity: null }] } as typeof line;
    expect(priceChangeNote(changed)).toMatch(/^ Price changed from KES\s?30 to KES\s?40\.$/);
    expect(priceChangeNote(line)).toBe("");
  });
});

describe("Re-review RR3 fixes", () => {
  it("RR3-1, RR3-5, RR4-1: a weak connection gives one error after the retries; the screen matches it and the area can be chosen again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
      await write("/api/v1/basket/zone", { zone: "kilimani" }, "PUT");
      let puts = 0;
      server.use(
        http.put("*/api/v1/basket/zone", () => {
          puts += 1;
          return unavailable();
        }),
      );
      const errors: string[] = [];
      const stop = subscribe(() => {
        const n = currentNotice();
        if (n?.tone === "error") errors.push(n.text);
      });
      function Picker() {
        const [slug, set] = useDeliveryArea();
        return (
          <>
            <button type="button" onClick={() => set("ruaka")}>
              choose Ruaka
            </button>
            <p>area: {slug ?? "none"}</p>
          </>
        );
      }
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(
        <>
          <LiveBasketButton zones={zones} mediaOrigins={[]} />
          <Picker />
        </>,
      );
      expect(await screen.findByText("area: kilimani")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
      await waitFor(() => expect(puts).toBe(1));
      for (let i = 0; i < 6; i++) await act(() => vi.advanceTimersByTimeAsync(10_000));
      await waitFor(() => expect(puts).toBe(4)); // first try + 3 retries, then it stops
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(puts).toBe(4);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/Your delivery area wasn't changed\.$/);
      // The screen matches "wasn't changed": the basket's area is shown again (RR4-1)…
      await waitFor(() => expect(screen.getByText("area: kilimani")).toBeInTheDocument());
      // …and choosing the area again sends it again (it was not refused).
      server.resetHandlers();
      await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
      await waitFor(() => expect(puts).toBe(4));
      await waitFor(async () => expect((await readBasket()).zone?.slug).toBe("ruaka"));
      await waitFor(() => expect(screen.getByText("area: ruaka")).toBeInTheDocument());
      stop();
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  it("RR3-3: a screen-reader-only message ends the open error", async () => {
    announceBasket("Sold out right now: Tomatoes. Nothing was added.", "error");
    announceBasket("Checkout opens soon.", "info", { visible: false });
    announceBasket("Added Carrots.");
    await waitFor(() => expect(currentNotice()?.text).toBe("Added Carrots."));
  });

  it("RR3-2: the sign-in client's phone wording comes from a module without zod", async () => {
    const fs = await import("node:fs");
    const source = fs.readFileSync("src/utils/phone-messages.ts", "utf8");
    expect(source).not.toMatch(/^import /m);
    expect(fs.readFileSync("src/features/authentication/allauth.ts", "utf8")).not.toMatch(/from "@\/utils\/phone"/);
  });
});

describe("Stage A FE-3: contract v0.3.3 (D-079 stock numbers)", () => {
  it("above the low-stock level a refusal gives no number, and the message says so without one", async () => {
    const { ApiError } = await import("@/api/errors");
    const { basketErrorMessage } = await import("@/features/cart/basket-messages");
    mockStore().setStock("sukuma-wiki", 30); // above the mock's low-stock level (10)
    const many = await write("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 40 });
    expect(many.status).toBe(409);
    const body = await many.json();
    expect(body.code).toBe("insufficient_stock");
    expect(body).not.toHaveProperty("max_quantity");
    const error = new ApiError({ status: 409, code: "insufficient_stock", title: "x" } as ConstructorParameters<typeof ApiError>[0]);
    expect(basketErrorMessage(error, "sukuma wiki bunch")).toBe("Not enough in stock: sukuma wiki bunch. Your basket was not changed.");
  });

  it("at the low-stock level the exact number is given, and one above it is not", async () => {
    mockStore().setStock("sukuma-wiki", 10);
    expect(await (await write("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 11 })).json()).toMatchObject({ max_quantity: 10 });
    mockStore().setStock("sukuma-wiki", 11);
    expect(await (await write("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 12 })).json()).not.toHaveProperty("max_quantity");
  });

  it("a limited line without a number: words instead of a number, and + is blocked", async () => {
    mockStore().setStock("sukuma-wiki", 40);
    await write("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 35 });
    mockStore().setStock("sukuma-wiki", 30); // stock fell below what is in the basket, still above low
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByText("Not all of these are available now: 30 counted in your total.")).toBeInTheDocument();
    const plus = screen.getByRole("button", { name: "One more Sukuma wiki bunch" });
    expect(plus).toHaveAttribute("aria-disabled", "true");
    expect(plus).toHaveAccessibleDescription("Not enough in stock for more");
  });
});

describe("Stage A FE-2: basket changes wait while a sign-in is confirmed", () => {
  afterEach(async () => (await import("@/features/cart/sign-in-hold")).endSignInHold());

  it("a change made during the hold is sent only after it ends, then the basket is read again", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    const { addToBasket } = await import("@/features/cart/basket-actions");
    const order: string[] = [];
    server.use(
      http.post("*/api/v1/basket/lines", () => {
        order.push("POST");
        return undefined;
      }),
      http.get("*/api/v1/basket", () => {
        order.push("GET");
        return undefined;
      }),
    );
    hold.startSignInHold();
    expect(hold.isSignInHeld()).toBe(true);
    const done = addToBasket(new QueryClient(), "product", "sukuma-wiki", "Sukuma wiki bunch");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(order).toEqual([]); // nothing sent while held
    hold.endSignInHold();
    expect(await done).toBe(true);
    expect(order).toEqual(["GET", "POST"]);
  });

  it("a hold left behind by a closed tab expires by itself", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    window.localStorage.setItem("sokofresh:sign-in-hold", String(Date.now() - 1));
    expect(hold.isSignInHeld()).toBe(false);
    expect(await hold.waitForSignIn()).toBe(false);
    window.localStorage.setItem("sokofresh:sign-in-hold", String(Date.now() + 300));
    const started = Date.now();
    expect(await hold.waitForSignIn()).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
  });

  it("the sign-in form holds during the confirmation and always releases it, also on a wrong code", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    let heldDuringConfirm: boolean | null = null;
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/confirm", () => {
        heldDuringConfirm = hold.isSignInHeld();
        return HttpResponse.json({ status: 400, errors: [{ message: "x", code: "incorrect_code", param: "code" }] }, { status: 400 });
      }),
    );
    window.turnstile = {
      render: (_el, o) => {
        queueMicrotask(() => o.callback("t"));
        return "w";
      },
      remove: () => undefined,
    };
    const { SignInForm } = await import("@/features/authentication/sign-in-form");
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await user.type(await screen.findByLabelText(/Mobile number/), "0712000111");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await user.type(await screen.findByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(heldDuringConfirm).toBe(true));
    await waitFor(() => expect(hold.isSignInHeld()).toBe(false));
    delete window.turnstile;
  });
});

describe("Stage A FE-2 / re-review SAF-5: changes waiting for sign-in after the baskets are combined", () => {
  afterEach(async () => (await import("@/features/cart/sign-in-hold")).endSignInHold());

  async function combinedSetup() {
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    const guest = await readBasket();
    const guestLine = guest.lines[0]!;
    const client = new QueryClient();
    client.setQueryData(BASKET_QUERY_KEY, guest);
    // After sign-in the same item sits in the account's line, with the account's own quantity added.
    const account = { ...guest, lines: [{ ...guestLine, id: "account-line-1", quantity: 3 }], item_count: 3 };
    const sent: string[] = [];
    server.use(
      http.get("*/api/v1/basket", () => HttpResponse.json(account)),
      http.delete("*/api/v1/basket/lines/:id", ({ params }) => {
        sent.push(`DELETE ${String(params.id)}`);
        return HttpResponse.json({ ...account, lines: [], item_count: 0 });
      }),
      http.patch("*/api/v1/basket/lines/:id", async ({ params, request }) => {
        const { quantity } = (await request.json()) as { quantity: number };
        sent.push(`PATCH ${String(params.id)} ${quantity}`);
        return HttpResponse.json({ ...account, lines: [{ ...account.lines[0]!, quantity }], item_count: quantity });
      }),
    );
    return { client, guestLine, sent };
  }

  it("Remove does not delete the account's combined line; it says what happened", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    const { removeFromBasket } = await import("@/features/cart/basket-actions");
    const { client, guestLine, sent } = await combinedSetup();
    hold.startSignInHold();
    const done = removeFromBasket(client, guestLine);
    await new Promise((resolve) => setTimeout(resolve, 300));
    hold.endSignInHold();
    expect(await done).toBe(true);
    expect(sent).toEqual([]);
    await waitFor(() => expect(currentNotice()?.text).toBe("Sukuma wiki bunch is now in your account's basket (3). Nothing was removed; remove it there if you don't want it."));
  });

  it("+ after the hold changes the account's line by one from its own quantity", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    const { changeQuantityBy } = await import("@/features/cart/basket-actions");
    const { client, guestLine, sent } = await combinedSetup();
    hold.startSignInHold();
    const done = changeQuantityBy(client, guestLine, 1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    hold.endSignInHold();
    expect(await done).toBe(true);
    expect(sent).toEqual(["PATCH account-line-1 4"]);
    await waitFor(() => expect(currentNotice()?.text).toMatch(/^Sukuma wiki bunch: 4 in your basket\./));
  });
});

describe("Re-review SAF-3: the hold can't be stuck by a clock change or another tab", () => {
  it("a value further ahead than one hold is ignored and removed", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    window.localStorage.setItem("sokofresh:sign-in-hold", `${Date.now() + 3_600_000}:other-tab`);
    expect(hold.isSignInHeld()).toBe(false);
    expect(window.localStorage.getItem("sokofresh:sign-in-hold")).toBeNull();
  });

  it("a tab ends only its own hold", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    window.localStorage.setItem("sokofresh:sign-in-hold", `${Date.now() + 10_000}:other-tab`);
    hold.endSignInHold();
    expect(hold.isSignInHeld()).toBe(true); // the other tab's sign-in is still going
    window.localStorage.removeItem("sokofresh:sign-in-hold");
  });
});

describe("Re-review SAF-6: a refusal without a number still blocks + with a reason", () => {
  it("after 'not enough in stock' above the low-stock level, + says so", async () => {
    mockStore().setStock("sukuma-wiki", 15); // above the mock's low-stock level
    await write("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 15 });
    const user = userEvent.setup();
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    const plus = await screen.findByRole("button", { name: "One more Sukuma wiki bunch" });
    expect(plus).not.toHaveAttribute("aria-disabled", "true");
    await user.click(plus);
    await waitFor(() => expect(plus).toHaveAttribute("aria-disabled", "true"));
    expect(plus).toHaveAccessibleDescription("Not enough in stock for more");
  });
});

describe("Integration review R-7: an area the shop no longer serves", () => {
  it("is forgotten quietly: no zone request, the basket's note explains it", async () => {
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    await write("/api/v1/basket/zone", { zone: "ruaka" }, "PUT");
    const real = await readBasket();
    let puts = 0;
    server.use(
      http.get("*/api/v1/basket", () =>
        HttpResponse.json({
          ...real,
          zone: null,
          delivery: null,
          total_kes: null,
          warnings: [{ code: "zone_unavailable", zone: "ruaka", lines_added: null, lines_combined: null, quantity_capped: null, lines_not_merged: null, items_not_merged: null }],
        }),
      ),
      http.put("*/api/v1/basket/zone", () => {
        puts += 1;
        return undefined;
      }),
    );
    function Shown() {
      const [slug] = useDeliveryArea();
      return <p>area: {slug ?? "none"}</p>;
    }
    // The browser still remembers Ruaka.
    const { adoptDeliveryArea } = await import("@/features/delivery/delivery-area-store");
    adoptDeliveryArea("ruaka");
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <BasketView zones={zones} mediaOrigins={[]} />
        <Shown />
      </>,
    );
    expect(await screen.findByText("We no longer deliver to your chosen area. Choose another area to see the delivery fee.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("area: none")).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(puts).toBe(0);
    expect(currentNotice()?.tone, String(currentNotice()?.text)).not.toBe("error");
  });
});

describe("Integration review UI-5: one Escape does one thing", () => {
  it("with a dialog open, Escape leaves the error message; with none open, it hides it", async () => {
    const { BasketNoticeRegion } = await import("@/features/cart/basket-notice");
    renderWithQuery(
      <>
        <div role="dialog" data-state="open" aria-label="Basket drawer">
          drawer
        </div>
        <BasketNoticeRegion />
      </>,
    );
    announceBasket("Sold out right now: Tomatoes. Nothing was added.", "error");
    const message = await screen.findByText("Sold out right now: Tomatoes. Nothing was added.");
    fireEvent.keyDown(document, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(message).toBeVisible(); // the drawer's Escape closed the drawer only
    screen.getByRole("dialog").setAttribute("data-state", "closed");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("Sold out right now: Tomatoes. Nothing was added.")).toBeNull());
  });
});

describe("Notice store: a newer message replaces one still waiting (re-review)", () => {
  it("two messages within 50 ms: only the second is shown", async () => {
    vi.useFakeTimers();
    try {
      const store = await import("@/features/cart/notice-store");
      store.__resetBasketNoticeForTests();
      store.announceBasket("First message");
      vi.advanceTimersByTime(20);
      store.announceBasket("Second message");
      vi.advanceTimersByTime(30); // the first one's 50 ms are up
      expect(store.currentNotice()).toBeNull();
      vi.advanceTimersByTime(30);
      expect(store.currentNotice()?.text).toBe("Second message");
      vi.advanceTimersByTime(200);
      expect(store.currentNotice()?.text).toBe("Second message");
    } finally {
      vi.useRealTimers();
    }
  });
});

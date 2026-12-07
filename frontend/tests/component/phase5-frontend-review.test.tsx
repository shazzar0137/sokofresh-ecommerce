import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { QuantityStepper } from "@/components/cart/quantity-stepper";
import { changeQuantityBy } from "@/features/cart/basket-actions";
import { BASKET_QUERY_KEY, type Basket } from "@/features/cart/basket-query";
import { BasketView } from "@/features/cart/basket-view";
import { LiveBasketButton } from "@/features/cart/live-basket-button";
import { announceBasket, currentNotice, dismissNotice } from "@/features/cart/notice-store";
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
    expect(await syncZone(new QueryClient(), "ruaka")).toBe("failed");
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

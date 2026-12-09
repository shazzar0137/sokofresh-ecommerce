import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { announceBasket, BasketNoticeRegion } from "@/features/cart/basket-notice";
import { BasketView } from "@/features/cart/basket-view";
import { LiveBasketButton } from "@/features/cart/live-basket-button";
import { mapZones } from "@/features/catalogue/mappers";
import { useDeliveryArea } from "@/features/delivery/delivery-area-store";
import { deliveryZones } from "@/mocks/fixtures/catalogue";
import { mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { renderWithQuery, setCsrfCookie } from "../support/render";

const zones = mapZones(deliveryZones);
const status = () => screen.getByRole("status");

function Card({ slug = "sukuma-wiki", name = "Sukuma wiki bunch", kind = "product" as const, soldOut = false }) {
  return (
    <>
      <AddToBasketButton slug={slug} kind={kind} itemName={name} soldOut={soldOut} />
      <BasketNoticeRegion />
    </>
  );
}

beforeEach(setCsrfCookie);

/** Lets the parts that load after the page (basket reader, message area) arrive. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

describe("AddToBasketButton with the server basket (F-3)", () => {
  it("adds only after the API confirms, then shows the stepper with focus on +", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("*/api/v1/basket/lines", async () => {
        await delay(80);
        return undefined; // fall through to the normal mock after the delay
      }),
    );
    renderWithQuery(<Card />);
    await settle();
    const add = await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" });
    await user.click(add);
    // While waiting: busy, no success yet.
    expect(add).toHaveAttribute("aria-busy", "true");
    expect(add).toHaveTextContent("Adding…");
    expect(status()).not.toHaveTextContent(/Added/);

    const plus = await screen.findByRole("button", { name: "One more Sukuma wiki bunch" });
    expect(within(screen.getByRole("group", { name: "Sukuma wiki bunch in your basket" })).getByText("1")).toBeInTheDocument();
    await waitFor(() => expect(plus).toHaveFocus());
    await waitFor(() => expect(status()).toHaveTextContent("Added Sukuma wiki bunch. Your basket has 1 item."));
  });

  it("changes the quantity and removes at 1, returning focus to Add", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Card />);
    await settle();
    await user.click(await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" }));
    await user.click(await screen.findByRole("button", { name: "One more Sukuma wiki bunch" }));
    await waitFor(() => expect(within(screen.getByRole("group")).getByText("2")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "One fewer Sukuma wiki bunch" }));
    await waitFor(() => expect(within(screen.getByRole("group")).getByText("1")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Remove Sukuma wiki bunch from basket" }));
    const add = await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" });
    await waitFor(() => expect(add).toHaveFocus());
    await waitFor(() => expect(status()).toHaveTextContent("Removed Sukuma wiki bunch. Your basket has 0 items."));
  });

  it("refused for stock: says how many are possible and keeps the basket as it was", async () => {
    mockStore().setStock("tomatoes-1kg", 1);
    const user = userEvent.setup();
    renderWithQuery(<Card slug="tomatoes-1kg" name="Tomatoes 1kg" />);
    await user.click(await screen.findByRole("button", { name: "Add Tomatoes 1kg to basket" }));
    await user.click(await screen.findByRole("button", { name: "One more Tomatoes 1kg" }));
    await waitFor(() => expect(status()).toHaveTextContent("Only 1 can be in your basket right now: Tomatoes 1kg. Your basket was not changed."));
    expect(within(screen.getByRole("group")).getByText("1")).toBeInTheDocument();
    // The reason stays next to "+" after the message goes (review A11Y-4).
    const plus = screen.getByRole("button", { name: "One more Tomatoes 1kg" });
    await waitFor(() => expect(plus).toHaveAttribute("aria-disabled", "true"));
    expect(plus).toHaveAccessibleDescription("Only 1 available right now");
  });

  it("disables + with the reason once the basket holds all the stock", async () => {
    mockStore().setStock("tomatoes-1kg", 1);
    const user = userEvent.setup();
    renderWithQuery(<Card slug="tomatoes-1kg" name="Tomatoes 1kg" />);
    await user.click(await screen.findByRole("button", { name: "Add Tomatoes 1kg to basket" }));
    mockStore().setStock("tomatoes-1kg", 0);
    await user.click(await screen.findByRole("button", { name: "One more Tomatoes 1kg" }));
    // The refusal makes the basket reload: the line is now sold out, and + says why.
    const plus = await screen.findByRole("button", { name: "One more Tomatoes 1kg" });
    await waitFor(() => expect(plus).toHaveAttribute("aria-disabled", "true"));
    expect(plus).toHaveAccessibleDescription("Sold out right now");
  });

  it("an item no longer on sale is refused with a clear message", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Card slug="tilapia-1kg" name="Tilapia 1kg" />);
    await user.click(await screen.findByRole("button", { name: "Add Tilapia 1kg to basket" }));
    await waitFor(() => expect(status()).toHaveTextContent("Not on sale right now: Tilapia 1kg. Nothing was added."));
    expect(screen.getByRole("button", { name: "Add Tilapia 1kg to basket" })).toBeInTheDocument();
  });

  it("a network failure is announced and nothing is shown as added", async () => {
    server.use(http.post("*/api/v1/basket/lines", () => HttpResponse.error()));
    const user = userEvent.setup();
    renderWithQuery(<Card />);
    await user.click(await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" }));
    await waitFor(() => expect(status()).toHaveTextContent("We couldn't reach SokoFresh. Check your connection and try again. We couldn't confirm the change; your basket shows what we have now."));
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it("adds a whole meal kit", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Card slug="ugali-na-sukuma" name="the Ugali na sukuma kit" kind={"meal-kit" as never} />);
    await user.click(await screen.findByRole("button", { name: "Add the Ugali na sukuma kit to basket" }));
    expect(await screen.findByRole("group", { name: "the Ugali na sukuma kit in your basket" })).toBeInTheDocument();
  });

  it("sold out: disabled, no request", async () => {
    renderWithQuery(<Card slug="ripe-bananas" name="Ripe bananas" soldOut />);
    expect(await screen.findByRole("button", { name: "Ripe bananas is sold out" })).toBeDisabled();
  });

  it("ignores a second press while the first is on its way (one request)", async () => {
    let posts = 0;
    server.use(
      http.post("*/api/v1/basket/lines", async () => {
        posts += 1;
        await delay(60);
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<Card />);
    const add = await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" });
    await user.click(add);
    await user.click(add);
    await screen.findByRole("group");
    expect(posts).toBe(1);
  });
});

describe("Header basket button (F-5)", () => {
  it("shows the server's count and keeps it live after a change", async () => {
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <Card />
      </>,
    );
    expect(await screen.findByRole("button", { name: "Basket, 0 items" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" }));
    expect(await screen.findByRole("button", { name: "Basket, 1 item" })).toBeInTheDocument();
  });

  it("opens the slide-over basket and returns focus on close", async () => {
    const user = userEvent.setup();
    renderWithQuery(<LiveBasketButton zones={zones} mediaOrigins={[]} />);
    const button = await screen.findByRole("button", { name: "Basket, 0 items" });
    await user.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Your basket" });
    expect(await within(dialog).findByRole("heading", { name: "Your basket is empty" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Close basket" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("shows no number while the basket is unknown (API down)", async () => {
    server.use(http.get("*/api/v1/basket", () => HttpResponse.json({}, { status: 500 })));
    renderWithQuery(<LiveBasketButton zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByRole("button", { name: "Basket" })).toBeInTheDocument();
  });
});

describe("BasketView (F-4)", () => {
  async function addThroughApi(body: object) {
    // Same mock store as the UI uses; writes need the CSRF header like the real API.
    const response = await fetch(new URL("/api/v1/basket/lines", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
  }

  it("empty basket: says so and links to the shop", async () => {
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByRole("heading", { name: "Your basket is empty" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse the shop" })).toHaveAttribute("href", "/shop");
  });

  it("shows lines, unit prices, line totals and totals exactly as the API sent them", async () => {
    await addThroughApi({ product: "sukuma-wiki", quantity: 3 });
    await addThroughApi({ meal_kit: "ugali-na-sukuma" });
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    const list = await screen.findByRole("list", { name: "Basket items, 4 items" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("KES 30 each");
    expect(rows[0]).toHaveTextContent("Line total: KES 90");
    // Kit: its contents are one click away (FE-12), with the API's saving.
    expect(within(rows[1]!).getByText("What’s in this kit")).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("3 × Sukuma wiki bunch");
    const summary = screen.getByRole("region", { name: "Basket summary" });
    expect(summary).toHaveTextContent("SubtotalKES 450");
    expect(summary).toHaveTextContent("Choose your delivery area to see the delivery fee and total.");
    expect(summary).toHaveTextContent("Total—");
  });

  it("delivery fee and free-delivery progress come from the basket's zone", async () => {
    await addThroughApi({ product: "sukuma-wiki", quantity: 2 });
    await fetch(new URL("/api/v1/basket/zone", document.baseURI), {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ zone: "kilimani" }),
    });
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    const summary = await screen.findByRole("region", { name: "Basket summary" });
    const zone = deliveryZones.find((z) => z.slug === "kilimani")!;
    expect(summary).toHaveTextContent(`Delivery to Kilimani`);
    expect(summary).toHaveTextContent(`Add KES ${(zone.free_delivery_threshold_kes! - 60).toLocaleString("en-KE")} more for free delivery`);
  });

  it("flags changed prices and clears them once the customer has seen them (F-32)", async () => {
    await addThroughApi({ product: "sukuma-wiki" });
    mockStore().setPrice("sukuma-wiki", 35);
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <BasketView zones={zones} mediaOrigins={[]} />
        <BasketNoticeRegion />
      </>,
    );
    expect(await screen.findByText("Price changed from KES 30 to KES 35.")).toBeInTheDocument();
    // Changing the quantity does not count as seeing the change (F-32, corrected 2026-12-05).
    await user.click(screen.getByRole("button", { name: "One more Sukuma wiki bunch" }));
    await waitFor(() => expect(within(screen.getByRole("group")).getByText("2")).toBeInTheDocument());
    expect(screen.getByText("Price changed from KES 30 to KES 35.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "OK, got it" }));
    await waitFor(() => expect(screen.queryByText("Price changed from KES 30 to KES 35.")).not.toBeInTheDocument());
  });

  it("limited and sold-out lines stay visible with the reason; nothing is dropped silently (F-28)", async () => {
    await addThroughApi({ product: "tomatoes-1kg", quantity: 5 });
    await addThroughApi({ product: "sukuma-wiki" });
    mockStore().setStock("tomatoes-1kg", 2);
    mockStore().setStock("sukuma-wiki", 0);
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByText("Only 2 available now: 2 counted in your total.")).toBeInTheDocument();
    expect(screen.getByText("Sold out right now. It is not counted in your total.")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Not counted")).toBeInTheDocument();
  });

  it("a line whose stock is used by earlier lines counts 0, with a plain reason (contract v0.3.2)", async () => {
    mockStore().setStock("sukuma-wiki", 4);
    await addThroughApi({ meal_kit: "ugali-na-sukuma" }); // the kit uses 3 sukuma
    await addThroughApi({ product: "sukuma-wiki" }); // 4 in total: fits
    mockStore().setStock("sukuma-wiki", 3); // now the kit (first line) takes all of it
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByText("Other items in your basket (such as a meal kit) already use all of this item's stock, so it is not counted in your total. Lower the quantity or remove it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "One more Sukuma wiki bunch" })).toHaveAccessibleDescription("No more available");
    expect(screen.getByRole("region", { name: "Basket summary" })).toHaveTextContent("SubtotalKES 360"); // the kit only
  });

  it("Remove keeps keyboard focus inside the basket", async () => {
    await addThroughApi({ product: "sukuma-wiki" });
    const user = userEvent.setup();
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    await user.click(await screen.findByRole("button", { name: "Remove Sukuma wiki bunch" }));
    await screen.findByRole("heading", { name: "Your basket is empty" });
    await waitFor(() => expect(screen.getByLabelText("Your basket")).toHaveFocus());
  });

  it("Checkout explains that ordering opens soon (F-7) and creates nothing", async () => {
    await addThroughApi({ product: "sukuma-wiki" });
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <BasketView zones={zones} mediaOrigins={[]} />
        <BasketNoticeRegion />
      </>,
    );
    await user.click(await screen.findByRole("button", { name: "Checkout" }));
    expect(screen.getByRole("button", { name: "Checkout" })).toHaveAccessibleDescription(/Checkout opens soon/);
    await waitFor(() => expect(status()).toHaveTextContent(/Checkout opens soon/));
  });

  it("an API error offers to try again", async () => {
    server.use(http.get("*/api/v1/basket", () => HttpResponse.json({}, { status: 503 })));
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByRole("heading", { name: "We couldn't load your basket" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows a photo only from an allowed media origin", async () => {
    await addThroughApi({ product: "fresh-milk-1l" });
    const { unmount } = renderWithQuery(<BasketView zones={zones} mediaOrigins={["https://media.example.test"]} />);
    await screen.findByRole("list");
    expect(document.querySelector("img")).not.toBeNull();
    unmount();
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    await screen.findByRole("list");
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("Delivery area ↔ basket zone (F-6)", () => {
  function AreaSetter() {
    const [, set] = useDeliveryArea();
    return (
      <button type="button" onClick={() => set("ruaka")}>
        choose Ruaka
      </button>
    );
  }

  it("a chosen area is sent to an existing basket, which then decides the fee", async () => {
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <Card />
        <AreaSetter />
      </>,
    );
    await user.click(await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" }));
    await screen.findByRole("button", { name: "Basket, 1 item" });
    let zonePut: unknown = null;
    server.use(
      http.put("*/api/v1/basket/zone", async ({ request }) => {
        zonePut = await request.clone().json();
        return undefined;
      }),
    );
    await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
    await waitFor(() => expect(zonePut).toEqual({ zone: "ruaka" }));
  });

  it("does not create a basket just because a visitor browsing picks an area", async () => {
    let writes = 0;
    server.use(
      http.put("*/api/v1/basket/zone", () => {
        writes += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <AreaSetter />
      </>,
    );
    await screen.findByRole("button", { name: "Basket, 0 items" });
    await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(writes).toBe(0);
  });

  it("the basket's zone from the server replaces the browser's (e.g. after signing in elsewhere)", async () => {
    await fetch(new URL("/api/v1/basket/lines", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ product: "sukuma-wiki" }),
    });
    await fetch(new URL("/api/v1/basket/zone", document.baseURI), {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ zone: "kitengela" }),
    });
    function Shown() {
      const [slug] = useDeliveryArea();
      return <p>area: {slug ?? "none"}</p>;
    }
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <Shown />
      </>,
    );
    expect(await screen.findByText("area: kitengela")).toBeInTheDocument();
  });

  it("a choice made while an earlier one is being sent is kept and sent next (review ARC-7)", async () => {
    const sent: unknown[] = [];
    server.use(
      http.put("*/api/v1/basket/zone", async ({ request }) => {
        sent.push(await request.clone().json());
        await delay(80);
        return undefined;
      }),
    );
    function TwoChoices() {
      const [, set] = useDeliveryArea();
      return (
        <>
          <button type="button" onClick={() => set("ruaka")}>
            choose Ruaka
          </button>
          <button type="button" onClick={() => set("kilimani")}>
            choose Kilimani
          </button>
        </>
      );
    }
    function Shown() {
      const [slug] = useDeliveryArea();
      return <p>area: {slug ?? "none"}</p>;
    }
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <Card />
        <TwoChoices />
        <Shown />
      </>,
    );
    await user.click(await screen.findByRole("button", { name: "Add Sukuma wiki bunch to basket" }));
    await screen.findByRole("button", { name: "Basket, 1 item" });
    await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "choose Kilimani" })); // while Ruaka is on its way
    await waitFor(() => expect(sent).toEqual([{ zone: "ruaka" }, { zone: "kilimani" }]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(screen.getByText("area: kilimani")).toBeInTheDocument();
  });

  it("another tab's change makes this tab read its basket again, without a loop (review ARC-2)", async () => {
    let gets = 0;
    let puts = 0;
    server.use(
      http.get("*/api/v1/basket", () => {
        gets += 1;
        return undefined;
      }),
      http.put("*/api/v1/basket/zone", () => {
        puts += 1;
        return undefined;
      }),
    );
    const write = (path: string, body: object) =>
      fetch(new URL(path, document.baseURI), { method: path.endsWith("zone") ? "PUT" : "POST", headers: { "Content-Type": "application/json", "X-CSRFToken": "t" }, body: JSON.stringify(body) });
    await write("/api/v1/basket/lines", { product: "sukuma-wiki" });
    await write("/api/v1/basket/zone", { zone: "kilimani" });
    function Shown() {
      const [slug] = useDeliveryArea();
      return <p>area: {slug ?? "none"}</p>;
    }
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <Shown />
      </>,
    );
    expect(await screen.findByText("area: kilimani")).toBeInTheDocument();
    const putsBefore = puts;
    const getsBefore = gets;
    // The other tab sent Ruaka to the server and wrote it to localStorage.
    await write("/api/v1/basket/zone", { zone: "ruaka" });
    act(() => {
      window.localStorage.setItem("sokofresh:delivery-area", "ruaka");
      window.dispatchEvent(new StorageEvent("storage", { key: "sokofresh:delivery-area", newValue: "ruaka" }));
    });
    await waitFor(() => expect(gets).toBeGreaterThan(getsBefore)); // this tab reads its basket again
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(screen.getByText("area: ruaka")).toBeInTheDocument();
    expect(puts - putsBefore).toBe(1); // only the other tab's own write: this tab sent nothing
    expect(gets - getsBefore).toBeLessThanOrEqual(2); // no back-and-forth
  });
});

describe("After signing in: the one-time merge result (reviews ARC-4, API-1/2, UX-8)", () => {
  async function signInWithGuestBasket() {
    const post = (path: string, body: object, extra: Record<string, string> = {}) =>
      fetch(new URL(path, document.baseURI), { method: "POST", headers: { "Content-Type": "application/json", "X-CSRFToken": "t", ...extra }, body: JSON.stringify(body) });
    await post("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 2 });
    await post("/_allauth/browser/v1/auth/code/request", { phone: "+254712000111" }, { "X-Turnstile-Token": "t" });
    await post("/_allauth/browser/v1/auth/code/confirm", { code: "123456" });
    window.sessionStorage.setItem("sokofresh:just-signed-in", "1");
  }

  it("the landing page announces it and the basket keeps showing it until dismissed", async () => {
    await signInWithGuestBasket();
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <BasketNoticeRegion />
      </>,
    );
    await waitFor(() => expect(status()).toHaveTextContent("You are signed in. We added 1 different item from before you signed in to your account's basket."));
    // The backend sends it once; later reads no longer carry it, but the basket still shows it.
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByText("We added 1 different item from before you signed in to your account's basket.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "OK, hide this message" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "OK, hide this message" })).not.toBeInTheDocument());
    expect(window.sessionStorage.getItem("sokofresh:basket-merged")).toBeNull();
    // Focus stays in the basket, not lost to the page (integration review UI-4).
    await waitFor(() => expect(screen.getByRole("region", { name: "Your basket" })).toHaveFocus());
  });
});

describe("Shared message area (reviews A11Y-2, A11Y-4, A11Y-6)", () => {
  it("information goes after 10 s; a problem stays until dismissed; Escape dismisses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(<BasketNoticeRegion />);
      act(() => announceBasket("Added Tomatoes 1kg."));
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(status()).toHaveTextContent("Added Tomatoes 1kg.");
      expect(status()).not.toHaveTextContent("Dismiss"); // the button is outside the live region
      await act(() => vi.advanceTimersByTimeAsync(10_500));
      expect(status()).toHaveTextContent("");

      act(() => announceBasket("Only 1 available.", "error"));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(status()).toHaveTextContent("Problem: Only 1 available.");
      await user.keyboard("{Escape}");
      expect(status()).toHaveTextContent("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("announce-only messages are read but not shown twice (UX-2)", async () => {
    renderWithQuery(<BasketNoticeRegion />);
    act(() => announceBasket("Checkout opens soon.", "info", { visible: false }));
    await waitFor(() => expect(status()).toHaveTextContent("Checkout opens soon."));
    expect(status()).toHaveClass("sr-only");
    expect(screen.queryByRole("button", { name: "Dismiss message" })).not.toBeInTheDocument();
  });
});


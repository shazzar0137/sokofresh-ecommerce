import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountButton } from "@/features/authentication/account-button";
import { SignInForm } from "@/features/authentication/sign-in-form";
import { loadTurnstile, type TurnstileApi } from "@/features/authentication/turnstile";
import { BasketNoticeRegion } from "@/features/cart/basket-notice";
import { BasketView } from "@/features/cart/basket-view";
import { LiveBasketButton } from "@/features/cart/live-basket-button";
import { mapZones } from "@/features/catalogue/mappers";
import { useDeliveryArea } from "@/features/delivery/delivery-area-store";
import { deliveryZones } from "@/mocks/fixtures/catalogue";
import { MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { mockStore } from "@/mocks/handlers";
import { server } from "@/mocks/node";

import { renderWithQuery, setCsrfCookie } from "../support/render";

/**
 * Edge cases from the Phase 5 test-quality review (QA-4, QA-6 to QA-9, QA-13).
 */

vi.mock("@/features/authentication/full-navigation", () => ({ navigateFully: vi.fn() }));

const zones = mapZones(deliveryZones);
const status = () => screen.getByRole("status");
const post = (path: string, body: object, extra: Record<string, string> = {}) =>
  fetch(new URL(path, document.baseURI), {
    method: path.endsWith("zone") ? "PUT" : "POST",
    headers: { "Content-Type": "application/json", "X-CSRFToken": "t", ...extra },
    body: JSON.stringify(body),
  });

interface Widget {
  callback: (token: string) => void;
  error: () => void;
  expired: () => void;
}
function installTurnstile() {
  const widgets: Widget[] = [];
  const api: TurnstileApi = {
    render: (_el, o) => {
      widgets.push({ callback: o.callback, error: o["error-callback"], expired: o["expired-callback"] });
      return String(widgets.length);
    },
    remove: vi.fn(),
  };
  window.turnstile = api;
  return widgets;
}

beforeEach(setCsrfCookie);
afterEach(() => {
  delete window.turnstile;
});

describe("Turnstile edge cases (QA-4)", () => {
  it("an expired token is not sent: the customer is asked to do the check again", async () => {
    const widgets = installTurnstile();
    let requests = 0;
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/request", () => {
        requests += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await waitFor(() => expect(widgets).toHaveLength(1));
    act(() => widgets[0]!.callback("t1"));
    act(() => widgets[0]!.expired());
    expect(await screen.findByText("The check timed out. Please complete it again.")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Mobile number/), "0712000111");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("Please complete the “not a robot” check first.")).toBeInTheDocument();
    expect(requests).toBe(0);
  });

  it("a widget error is announced as a status", async () => {
    const widgets = installTurnstile();
    renderWithQuery(<SignInForm />);
    await waitFor(() => expect(widgets).toHaveLength(1));
    act(() => widgets[0]!.error());
    const message = await screen.findByText("The security check couldn’t load. Check your connection, then reload the page.");
    expect(message.closest('[role="status"]')).not.toBeNull();
  });

  it("if Cloudflare's script fails to load, a later attempt tries again", async () => {
    const first = loadTurnstile();
    const script1 = [...document.head.querySelectorAll("script")].pop()!;
    script1.dispatchEvent(new Event("error"));
    await expect(first).rejects.toThrow("Turnstile could not load");
    void loadTurnstile().catch(() => undefined);
    const scripts = [...document.head.querySelectorAll('script[src*="challenges.cloudflare.com"]')];
    expect(scripts.length).toBeGreaterThanOrEqual(2);
  });
});

describe("Sign-in edge cases (QA-8)", () => {
  async function toCodeStep(user: ReturnType<typeof userEvent.setup>, phone = "0712000111") {
    await user.type(await screen.findByLabelText(/Mobile number/), phone);
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByLabelText("6-digit code");
  }

  it("the backend's invalid_phone goes on the phone field", async () => {
    const widgets = installTurnstile();
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/request", () =>
        HttpResponse.json({ status: 400, errors: [{ message: "x", code: "invalid_phone", param: "phone" }] }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await waitFor(() => expect(widgets).toHaveLength(1));
    act(() => widgets[0]!.callback("t"));
    await user.type(screen.getByLabelText(/Mobile number/), "0712000111");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("Enter a Kenyan mobile number, for example 0712 345 678.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Mobile number/)).toHaveFocus();
  });

  it("a resend refused with 429 restarts the wait from Retry-After", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      window.turnstile = {
        render: (_el, o) => {
          queueMicrotask(() => o.callback("t"));
          return "w";
        },
        remove: vi.fn(),
      };
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(<SignInForm />);
      await toCodeStep(user);
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      server.use(
        http.post("*/_allauth/browser/v1/auth/code/request", () =>
          HttpResponse.json({ status: 429, errors: [{ message: "x", code: "too_many_requests" }] }, { status: 429, headers: { "Retry-After": "300" } }),
        ),
      );
      await user.click(await screen.findByRole("button", { name: "Send a new code" }));
      await user.click(await screen.findByRole("button", { name: "Send the new code" }));
      expect(await screen.findByText(/Please try again in 5 minutes\./)).toBeInTheDocument();
      expect(await screen.findByText(/You can ask for a new code in 5 minutes\./)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Session expiry (QA-7)", () => {
  it("the Account menu asks the server again: an expired session shows 'Sign in'", async () => {
    await post("/_allauth/browser/v1/auth/code/request", { phone: "+254712000111" }, { "X-Turnstile-Token": "t" });
    await post("/_allauth/browser/v1/auth/code/confirm", { code: MOCK_SMS_CODE });
    const user = userEvent.setup();
    renderWithQuery(<AccountButton />);
    const button = await screen.findByRole("button", { name: "Account" });
    await user.click(button);
    expect(await screen.findByText(/Signed in as/)).toBeInTheDocument();
    await user.click(button); // close
    server.use(http.get("*/_allauth/browser/v1/auth/session", () => HttpResponse.json({ status: 401, meta: { is_authenticated: false } }, { status: 401 })));
    await user.click(button); // open again
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});

describe("Zone edge cases (QA-6)", () => {
  function AreaSetter() {
    const [, set] = useDeliveryArea();
    return (
      <button type="button" onClick={() => set("ruaka")}>
        choose Ruaka
      </button>
    );
  }

  it("an area the basket refuses is sent once, and the browser goes back to the basket's zone", async () => {
    await post("/api/v1/basket/lines", { product: "sukuma-wiki" });
    await post("/api/v1/basket/zone", { zone: "kilimani" });
    let puts = 0;
    server.use(
      http.put("*/api/v1/basket/zone", () => {
        puts += 1;
        return HttpResponse.json(
          { type: "about:blank", title: "Validation failed", status: 422, detail: "x", code: "validation_error", errors: [{ field: "zone", code: "invalid", message: "x" }] },
          { status: 422 },
        );
      }),
    );
    function Shown() {
      const [slug] = useDeliveryArea();
      return <p>area: {slug ?? "none"}</p>;
    }
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <LiveBasketButton zones={zones} mediaOrigins={[]} />
        <AreaSetter />
        <Shown />
        <BasketNoticeRegion />
      </>,
    );
    expect(await screen.findByText("area: kilimani")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
    await waitFor(() => expect(puts).toBe(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(puts).toBe(1); // no loop
    expect(screen.getByText("area: kilimani")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("We don't deliver to that area. Choose another area; your basket keeps its delivery area."));
  });

  it("a zone the shop no longer serves is explained in the basket", async () => {
    await post("/api/v1/basket/lines", { product: "sukuma-wiki" });
    const real = await (await fetch(new URL("/api/v1/basket", document.baseURI))).json();
    server.use(
      http.get("*/api/v1/basket", () =>
        HttpResponse.json({
          ...real,
          zone: null,
          delivery: null,
          total_kes: null,
          warnings: [{ code: "zone_unavailable", zone: "old-area", lines_added: null, lines_combined: null, quantity_capped: null, lines_not_merged: null, items_not_merged: null }],
        }),
      ),
    );
    renderWithQuery(<BasketView zones={zones} mediaOrigins={[]} />);
    expect(await screen.findByText("We no longer deliver to your chosen area. Choose another area to see the delivery fee.")).toBeInTheDocument();
  });
});

describe("Basket limits through the mock API (QA-9, QA-13; the 50-line limit is unit-tested only: the fixture has too few items)", () => {
  it("99 per item: + is refused with the limit and then blocked", async () => {
    mockStore().setStock("sukuma-wiki", 500);
    await post("/api/v1/basket/lines", { product: "sukuma-wiki", quantity: 99 });
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <BasketView zones={zones} mediaOrigins={[]} />
        <BasketNoticeRegion />
      </>,
    );
    const plus = await screen.findByRole("button", { name: "One more Sukuma wiki bunch" });
    expect(plus).toHaveAttribute("aria-disabled", "true");
    expect(plus).toHaveAccessibleDescription("Up to 99 per item");
    await user.click(plus); // ignored: nothing sent
    expect(screen.getByRole("group", { name: "Sukuma wiki bunch in your basket" })).toHaveTextContent("99");
  });

  it("a rate-limited write is reported and changes nothing", async () => {
    server.use(
      http.post("*/api/v1/basket/lines", () =>
        HttpResponse.json(
          { type: "about:blank", title: "Too many requests", status: 429, detail: "x", code: "rate_limited", errors: [] },
          { status: 429, headers: { "Retry-After": "30" } },
        ),
      ),
    );
    await post("/api/v1/basket/lines", { product: "sukuma-wiki" }).catch(() => undefined);
    const { AddToBasketButton } = await import("@/components/products/add-to-basket-button");
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <AddToBasketButton slug="tomatoes-1kg" kind="product" itemName="Tomatoes 1kg" />
        <BasketNoticeRegion />
      </>,
    );
    await user.click(await screen.findByRole("button", { name: "Add Tomatoes 1kg to basket" }));
    await waitFor(() => expect(status()).toHaveTextContent("Too many changes at once. Please wait a moment and try again."));
  });
});


describe("Re-review fixes (RR-3 to RR-6)", () => {
  it("basket writes are sent one at a time, in order (RR-5)", async () => {
    const { QueryClient } = await import("@tanstack/react-query");
    const actions = await import("@/features/cart/basket-actions");
    const client = new QueryClient();
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post("*/api/v1/basket/lines", async ({ request }) => {
        const body = (await request.clone().json()) as { product: string };
        order.push(`start ${body.product}`);
        if (body.product === "sukuma-wiki") await held;
        order.push(`end ${body.product}`);
        return undefined;
      }),
    );
    const first = actions.addToBasket(client, "product", "sukuma-wiki", "Sukuma wiki bunch");
    const second = actions.addToBasket(client, "product", "tomatoes-1kg", "Tomatoes 1kg");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(order).toEqual(["start sukuma-wiki"]); // the second waits
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["start sukuma-wiki", "end sukuma-wiki", "start tomatoes-1kg", "end tomatoes-1kg"]);
  });

  it("the change message uses the server's quantity; a timeout does not claim nothing changed (RR-6)", async () => {
    const { QueryClient } = await import("@tanstack/react-query");
    const actions = await import("@/features/cart/basket-actions");
    const { currentNotice } = await import("@/features/cart/notice-store");
    const { ApiError } = await import("@/api/errors");
    const { basketErrorMessage } = await import("@/features/cart/basket-messages");
    const client = new QueryClient();
    await post("/api/v1/basket/lines", { product: "sukuma-wiki" });
    const basket = await (await fetch(new URL("/api/v1/basket", document.baseURI))).json();
    const line = basket.lines[0];
    server.use(
      http.patch("*/api/v1/basket/lines/:id", () => HttpResponse.json({ ...basket, lines: [{ ...line, quantity: 2 }], item_count: 2 })),
    );
    expect(await actions.changeQuantity(client, line, 5)).toBe(true);
    await waitFor(() => expect(currentNotice()?.text).toMatch(/: 2 in your basket/));
    const timeout = new ApiError({ status: 0, code: "timeout", title: "x" } as ConstructorParameters<typeof ApiError>[0]);
    expect(basketErrorMessage(timeout, "x")).toMatch(/couldn.t confirm the change/);
    expect(basketErrorMessage(timeout, "x")).not.toMatch(/not changed/);
  });

  it("a refused area chosen again goes straight back to the basket's zone (RR-4)", async () => {
    await post("/api/v1/basket/lines", { product: "sukuma-wiki" });
    await post("/api/v1/basket/zone", { zone: "kilimani" });
    let puts = 0;
    server.use(
      http.put("*/api/v1/basket/zone", () => {
        puts += 1;
        return HttpResponse.json(
          { type: "about:blank", title: "Validation failed", status: 422, detail: "x", code: "validation_error", errors: [{ field: "zone", code: "invalid", message: "x" }] },
          { status: 422 },
        );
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
    await waitFor(() => expect(screen.getByText("area: kilimani")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "choose Ruaka" }));
    await waitFor(() => expect(screen.getByText("area: kilimani")).toBeInTheDocument());
    expect(puts).toBe(1);
  });

  it("a newer area chosen while a refused one is in flight is still sent (RR2-1)", async () => {
    await post("/api/v1/basket/lines", { product: "sukuma-wiki" });
    await post("/api/v1/basket/zone", { zone: "kilimani" });
    const sent: (string | null)[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.put("*/api/v1/basket/zone", async ({ request }) => {
        const { zone } = (await request.clone().json()) as { zone: string | null };
        sent.push(zone);
        if (zone === "ruaka") {
          await held;
          return HttpResponse.json(
            { type: "about:blank", title: "Validation failed", status: 422, detail: "x", code: "validation_error", errors: [{ field: "zone", code: "invalid", message: "x" }] },
            { status: 422 },
          );
        }
        return undefined; // the normal handler accepts it
      }),
    );
    const other = zones.find((z) => z.slug !== "ruaka" && z.slug !== "kilimani")!.slug;
    function Picker() {
      const [slug, set] = useDeliveryArea();
      return (
        <>
          <button type="button" onClick={() => set("ruaka")}>
            first
          </button>
          <button type="button" onClick={() => set(other)}>
            second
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
    await user.click(screen.getByRole("button", { name: "first" }));
    await waitFor(() => expect(sent).toEqual(["ruaka"]));
    await user.click(screen.getByRole("button", { name: "second" }));
    release();
    await waitFor(() => expect(sent).toEqual(["ruaka", other]));
    await waitFor(() => expect(screen.getByText(`area: ${other}`)).toBeInTheDocument());
  });
});

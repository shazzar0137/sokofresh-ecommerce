import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountButton } from "@/features/authentication/account-button";
import { SignInForm } from "@/features/authentication/sign-in-form";
import { type TurnstileApi } from "@/features/authentication/turnstile";
import { BasketNoticeRegion } from "@/features/cart/basket-notice";
import { BASKET_QUERY_KEY, useBasket } from "@/features/cart/basket-query";
import { MOCK_NUMBERS, MOCK_SMS_CODE } from "@/mocks/fixtures/store";
import { server } from "@/mocks/node";

import { navigateFully } from "@/features/authentication/full-navigation";

import { setNavigation } from "../support/next-navigation";
import { renderWithQuery, setCsrfCookie } from "../support/render";

// Leaving the sign-in page is a full page load (SEC-3); jsdom cannot navigate, so it is recorded.
vi.mock("@/features/authentication/full-navigation", () => ({ navigateFully: vi.fn() }));

/** Stand-in for Cloudflare's widget: solves at once unless told otherwise; records renders. */
function installTurnstile({ solve = true } = {}) {
  const widgets: { callback: (token: string) => void; error: () => void; expired: () => void }[] = [];
  const api: TurnstileApi = {
    render: (_el, options) => {
      widgets.push({ callback: options.callback, error: options["error-callback"], expired: options["expired-callback"] });
      if (solve) queueMicrotask(() => options.callback(`token-${widgets.length}`));
      return String(widgets.length);
    },
    remove: vi.fn(),
  };
  window.turnstile = api;
  return widgets;
}

beforeEach(() => {
  setCsrfCookie();
  installTurnstile();
});
afterEach(() => {
  delete window.turnstile;
  vi.mocked(navigateFully).mockClear();
});

/** The sign-in form's error box (focused when it appears, review A11Y-10). */
async function formError(): Promise<HTMLElement> {
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>("[data-form-error]");
    expect(el).not.toBeNull();
    return el!;
  });
}

async function enterPhone(user: ReturnType<typeof userEvent.setup>, phone = "0712 000 111") {
  await user.type(await screen.findByLabelText(/Mobile number/), phone);
  await user.click(screen.getByRole("button", { name: "Send code" }));
}

describe("SignInForm (F-1, F-2)", () => {
  it("phone → code → signed in, then back to the page the customer came from", async () => {
    setNavigation("/sign-in", "next=/basket");
    const user = userEvent.setup();
    const { client } = renderWithQuery(
      <>
        <SignInForm />
        <BasketNoticeRegion />
      </>,
    );
    const refetch = vi.spyOn(client, "invalidateQueries");
    await enterPhone(user);
    const code = await screen.findByLabelText("6-digit code");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(code).toHaveAttribute("inputmode", "numeric");
    await waitFor(() => expect(code).toHaveFocus());
    expect(code).toHaveAccessibleDescription("We sent it by SMS to 0712 000 111. It works for 5 minutes.");
    await user.type(code, MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalledWith("/basket"));
    // The one-time "baskets combined" result is kept for this tab before leaving
    // (reviews ARC-4, API-1); the next page says "signed in" with it.
    expect(refetch).not.toHaveBeenCalledWith({ queryKey: BASKET_QUERY_KEY });
    expect(window.sessionStorage.getItem("sokofresh:just-signed-in")).toBe("1");
  });

  it("keeps the 'baskets combined' result for the next page (ARC-4)", async () => {
    await fetch(new URL("/api/v1/basket/lines", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ product: "sukuma-wiki" }),
    });
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    expect(JSON.parse(window.sessionStorage.getItem("sokofresh:basket-merged")!)).toMatchObject({ code: "basket_merged", lines_added: 1 });
  });

  it("keeps the form ('Signing you in…') until it leaves, so the one-time result can't be lost (RR-1)", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("*/api/v1/basket", async () => {
        await held;
        return undefined; // then the normal handler answers
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Signing you in…")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Continue" })).toBeNull();
    release();
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
  });

  it("an older merge result in this tab is not shown for a new sign-in (RR-2)", async () => {
    window.sessionStorage.setItem("sokofresh:basket-merged", JSON.stringify({ code: "basket_merged", lines_added: 3 }));
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    expect(window.sessionStorage.getItem("sokofresh:basket-merged")).toBeNull(); // nothing to merge this time
  });

  it("a double submit of the code sends one confirmation (FR-3)", async () => {
    let confirms = 0;
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/confirm", () => {
        confirms += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    const form = screen.getByRole("button", { name: "Sign in" }).closest("form")!;
    act(() => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    expect(confirms).toBe(1);
  });

  it("too many code tries: says so for this step, with the wait (FR-6)", async () => {
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/confirm", () =>
        Response.json({ status: 429, errors: [{ message: "x", code: "too_many_login_attempts" }] }, { status: 429, headers: { "Retry-After": "120" } }),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await formError()).toHaveTextContent("Too many tries. Please wait 2 minutes, then ask for a new code.");
  });

  it("signed in elsewhere while typing: the number typed is kept, with a note (FR-10)", async () => {
    const user = userEvent.setup();
    const { client } = renderWithQuery(<SignInForm />);
    await user.type(await screen.findByLabelText(/Mobile number/), "0712 000 111");
    act(() => client.setQueryData(["session"], { id: 1, display: "+2547*****111" }));
    expect(await screen.findByText(/You are already signed in\./)).toBeInTheDocument();
    expect(screen.getByLabelText(/Mobile number/)).toHaveValue("0712 000 111");
  });

  it("never returns to another website (also via dot-segments, SEC-1)", async () => {
    setNavigation("/sign-in", "next=/..//evil.example/x");
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalledWith("/"));
  });

  it("the phone form posts (never a GET with the number in the address, SEC-2)", async () => {
    renderWithQuery(<SignInForm />);
    const form = (await screen.findByLabelText(/Mobile number/)).closest("form")!;
    expect(form).toHaveAttribute("method", "post");
    expect(screen.getByRole("button", { name: "Send code" })).toBeEnabled(); // enabled once interactive
  });

  it("checks the number before sending anything, and sends it normalised", async () => {
    let sent: unknown = null;
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/request", async ({ request }) => {
        sent = await request.clone().json();
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user, "020 123 4567");
    expect(await screen.findByText("Enter a Kenyan mobile number, for example 0712 345 678.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Mobile number/)).toHaveAttribute("aria-invalid", "true");
    expect(sent).toBeNull();
    await user.clear(screen.getByLabelText(/Mobile number/));
    await enterPhone(user, "+254 712-000-111");
    await screen.findByLabelText("6-digit code");
    expect(sent).toEqual({ phone: "+254712000111" });
  });

  it("empty number: asks for it, focuses the field, and the message updates as the customer types (F0, plain validation)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    const field = await screen.findByLabelText(/Mobile number/);
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("Enter your mobile number.")).toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(field).toHaveAccessibleDescription(/Enter your mobile number\./);
    // After a failed try, the message follows the typing: wrong, then right.
    await user.type(field, "020");
    expect(screen.getByText("Enter a Kenyan mobile number, for example 0712 345 678.")).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "0712 000 111");
    expect(screen.queryByText("Enter a Kenyan mobile number, for example 0712 345 678.")).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute("aria-invalid");
  });

  it("no message while typing before the first try (only after Send code)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await user.type(await screen.findByLabelText(/Mobile number/), "020");
    expect(screen.queryByText("Enter a Kenyan mobile number, for example 0712 345 678.")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Mobile number/)).not.toHaveAttribute("aria-invalid");
  });

  it("asks for the robot check when it is not done yet", async () => {
    installTurnstile({ solve: false });
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    const alert = await formError();
    expect(alert).toHaveTextContent("Please complete the “not a robot” check first.");
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("a refused robot check shows a fresh widget (tokens work once)", async () => {
    const widgets = installTurnstile({ solve: false });
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await waitFor(() => expect(widgets).toHaveLength(1));
    act(() => widgets[0]!.callback("fail"));
    await enterPhone(user);
    expect(await formError()).toHaveTextContent("We couldn't confirm you're not a robot. Please complete the check again.");
    await waitFor(() => expect(widgets).toHaveLength(2));
  });

  it("rate limit: says how long to wait (Retry-After)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user, MOCK_NUMBERS.rateLimited);
    expect(await formError()).toHaveTextContent("Too many codes have been requested for this number or from this connection. Please try again in 9 minutes.");
  });

  it("SMS not available: says so plainly", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user, MOCK_NUMBERS.smsUnavailable);
    expect(await formError()).toHaveTextContent("We can't send codes right now. Please try again later.");
  });

  it("wrong code: error on the field; after 3 tries asks for a new code at once", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    const code = await screen.findByLabelText("6-digit code");
    for (let i = 0; i < 3; i += 1) {
      await user.clear(code);
      await user.type(code, "000000");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByText("That code isn't right. Check the SMS and try again.");
    }
    expect(code).toHaveAttribute("aria-invalid", "true");
    await user.clear(code);
    await user.type(code, MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await formError()).toHaveTextContent("That code has expired or was used too many times. Send a new code.");
    // No waiting once the code is gone.
    expect(screen.getByRole("button", { name: "Send a new code" })).toBeInTheDocument();
  });

  it("checks the code format before sending it", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), "12ab");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter the 6-digit code from the SMS.")).toBeInTheDocument();
  });

  it("a wrong code format focuses the field, the message clears as it is corrected, and spaces around the code are ignored (F0)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    const field = await screen.findByLabelText("6-digit code");
    await user.type(field, "12");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter the 6-digit code from the SMS.")).toBeInTheDocument();
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, MOCK_SMS_CODE);
    expect(screen.queryByText("Enter the 6-digit code from the SMS.")).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute("aria-invalid");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(navigateFully).toHaveBeenCalled());
  });

  it("resend waits 60 seconds, then needs a new robot check, and the server's limits still apply", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(
        <>
          <SignInForm />
          <BasketNoticeRegion />
        </>,
      );
      await enterPhone(user);
      expect(await screen.findByText(/You can ask for a new code in 1 minute\./)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Send a new code" })).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      await user.click(await screen.findByRole("button", { name: "Send a new code" }));
      await user.click(await screen.findByRole("button", { name: "Send the new code" }));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("We sent a new code to 0712 000 111."));
    } finally {
      vi.useRealTimers();
    }
  });

  it("'Use a different number' goes back to the phone step, with focus there and no wait (A11Y-3)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.click(await screen.findByRole("button", { name: "Use a different number" }));
    const phone = await screen.findByLabelText(/Mobile number/);
    await waitFor(() => expect(phone).toHaveFocus());
    expect(screen.getByRole("button", { name: "Send code" })).toBeEnabled();
  });

  it("after a rate limit the phone step shows the wait and blocks the button (UX-7)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignInForm />);
    await enterPhone(user, MOCK_NUMBERS.rateLimited);
    await formError();
    expect(screen.getByRole("button", { name: "Try again in 9 minutes" })).toBeDisabled();
  });

  it("'Send a new code' moves focus to the security check (A11Y-3)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithQuery(<SignInForm />);
      await enterPhone(user);
      await screen.findByLabelText("6-digit code");
      await act(() => vi.advanceTimersByTimeAsync(61_000));
      await user.click(await screen.findByRole("button", { name: "Send a new code" }));
      await waitFor(() => expect(screen.getByText("Security check")).toHaveFocus());
    } finally {
      vi.useRealTimers();
    }
  });

  it("already signed in: offers to continue instead of a form", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    unmount();
    renderWithQuery(<SignInForm />);
    expect(await screen.findByText(/You are signed in as/)).toHaveTextContent("+2547*****111");
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/");
  });
});

describe("Account menu (F-1)", () => {
  it("signed out: a full-page link to sign in that comes back here", async () => {
    setNavigation("/shop");
    const user = userEvent.setup();
    renderWithQuery(<AccountButton />);
    const button = await screen.findByRole("button", { name: "Account" }); // the menu loads after the page
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", "/sign-in?next=%2Fshop");
  });

  it("signed in: shows the masked number; sign-out keeps the saved basket and reloads the basket", async () => {
    // Sign in through the mock first.
    await fetch(new URL("/_allauth/browser/v1/auth/code/request", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t", "X-Turnstile-Token": "t" },
      body: JSON.stringify({ phone: "+254712000111" }),
    });
    await fetch(new URL("/_allauth/browser/v1/auth/code/confirm", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ code: MOCK_SMS_CODE }),
    });
    const user = userEvent.setup();
    const { client } = renderWithQuery(
      <>
        <AccountButton />
        <BasketNoticeRegion />
      </>,
    );
    const reset = vi.spyOn(client, "resetQueries");
    await user.click(await screen.findByRole("button", { name: "Account" }));
    expect(await screen.findByText(/Signed in as/)).toHaveTextContent("Signed in as +2547*****111");
    expect(document.body).not.toHaveTextContent("712000111");
    expect(screen.getByRole("link", { name: "Your orders" })).toHaveAttribute("href", "/orders"); // Phase 6
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("You are signed out. Your basket is saved in your account for next time."));
    // The account's basket is removed from the screen at once (SEC-5).
    expect(reset).toHaveBeenCalledWith({ queryKey: BASKET_QUERY_KEY });
    await waitFor(() => expect(screen.getByRole("button", { name: "Account" })).toHaveFocus());
  });

  it("sign-out also forgets a kept merge result (shared phones, RR-2)", async () => {
    await fetch(new URL("/_allauth/browser/v1/auth/code/request", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t", "X-Turnstile-Token": "t" },
      body: JSON.stringify({ phone: "+254712000111" }),
    });
    await fetch(new URL("/_allauth/browser/v1/auth/code/confirm", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ code: MOCK_SMS_CODE }),
    });
    window.sessionStorage.setItem("sokofresh:basket-merged", JSON.stringify({ code: "basket_merged", lines_added: 3 }));
    const user = userEvent.setup();
    renderWithQuery(<AccountButton />);
    await user.click(await screen.findByRole("button", { name: "Account" }));
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(window.sessionStorage.getItem("sokofresh:basket-merged")).toBeNull());
  });

  it("Escape closes the panel and returns focus to the button", async () => {
    const user = userEvent.setup();
    renderWithQuery(<AccountButton />);
    const button = await screen.findByRole("button", { name: "Account" }); // the menu loads after the page
    await user.click(button);
    await screen.findByRole("link", { name: "Sign in" });
    await user.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveFocus();
  });
});

describe("Stage A FE-4: privacy notice (D-080)", () => {
  it("is shown on the phone step with the approved wording and is read with the Send button", async () => {
    renderWithQuery(<SignInForm />);
    const notice = await screen.findByText(/We use your phone number to send your sign-in code and to identify your account and basket\./);
    expect(notice).toHaveTextContent(
      "We use your phone number to send your sign-in code and to identify your account and basket. We don’t share it with anyone except our SMS provider, which delivers the code. See our privacy policy for how long we keep your data and how to ask us to delete it.",
    );
    expect(screen.getByRole("button", { name: "Send code" })).toHaveAccessibleDescription(notice.textContent!.replace(/\s+/g, " ").trim());
    // No policy page yet: the words are there without a link to a missing page.
    expect(screen.queryByRole("link", { name: "privacy policy" })).toBeNull();
  });
});

describe("Integration review R-11: the sign-in hold is renewed after a slow confirmation", () => {
  it("still holds 25 s after the code was sent when the confirmation took 18 s (one hold is 20 s)", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    const start = new Date("2026-12-09T10:00:00Z").getTime();
    vi.useFakeTimers({ toFake: ["Date"] }); // only the clock: requests and rendering run normally
    vi.setSystemTime(start);
    try {
      let answerConfirm!: () => void;
      let answerBasket!: () => void;
      const confirmReceived = { value: false };
      const basketRead = { value: false };
      server.use(
        http.post("*/_allauth/browser/v1/auth/code/confirm", async () => {
          confirmReceived.value = true;
          await new Promise<void>((resolve) => (answerConfirm = resolve));
          return undefined; // then the normal handler signs in
        }),
        http.get("*/api/v1/basket", async () => {
          basketRead.value = true;
          await new Promise<void>((resolve) => (answerBasket = resolve));
          return undefined;
        }),
      );
      const user = userEvent.setup();
      renderWithQuery(<SignInForm />);
      await enterPhone(user);
      await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(confirmReceived.value).toBe(true));
      expect(hold.isSignInHeld()).toBe(true);

      vi.setSystemTime(start + 18_000); // the confirmation answers after 18 s
      answerConfirm();
      await waitFor(() => expect(basketRead.value).toBe(true));
      vi.setSystemTime(start + 25_000); // the basket read is slow too
      expect(hold.isSignInHeld()).toBe(true); // renewed when the confirmation answered
      answerBasket();
      await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
      expect(hold.isSignInHeld()).toBe(false); // and released when done
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("KI-036: basket reads wait while a sign-in code is confirmed", () => {
  // A read sent with the old guest cookie while the code is confirmed can come
  // back after it and replace the new signed-in cookie (the customer is signed
  // out again: header count 0); a read just after it can take the one-time
  // "baskets combined" result before the sign-in form reads it.
  function Reader() {
    const { data } = useBasket();
    return <p>reader: {data ? data.item_count : "…"}</p>;
  }

  async function guestItem() {
    await fetch(new URL("/api/v1/basket/lines", document.baseURI), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": "t" },
      body: JSON.stringify({ product: "sukuma-wiki" }),
    });
  }

  it("a basket reader that starts during the confirmation sends nothing until the sign-in is settled; the form keeps the result", async () => {
    await guestItem();
    let answerConfirm!: () => void;
    let confirming = false;
    const reads: string[] = [];
    server.use(
      http.post("*/_allauth/browser/v1/auth/code/confirm", async () => {
        confirming = true;
        await new Promise<void>((resolve) => (answerConfirm = resolve));
        confirming = false;
        return undefined;
      }),
      http.get("*/api/v1/basket", () => {
        reads.push(confirming ? "during confirmation" : "after");
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const { client } = renderWithQuery(<SignInForm />);
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(confirming).toBe(true));
    // The header's live part mounts now (its chunk arrived late).
    render(
      <QueryClientProvider client={client}>
        <Reader />
      </QueryClientProvider>,
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(reads).toEqual([]);
    answerConfirm();
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    expect(JSON.parse(window.sessionStorage.getItem("sokofresh:basket-merged")!)).toMatchObject({ code: "basket_merged", lines_added: 1 });
    expect(reads[0]).toBe("after"); // the form's own read, which took the result
    expect(reads).not.toContain("during confirmation");
  });

  it("a read already on its way when Sign in is pressed finishes before the code is sent", async () => {
    let answerRead!: () => void;
    let held = false;
    let readInFlight = false;
    let confirmedWhileRead = false;
    server.use(
      http.get("*/api/v1/basket", async () => {
        if (held) return undefined; // only the first read is held
        held = true;
        readInFlight = true;
        await new Promise<void>((resolve) => (answerRead = resolve));
        readInFlight = false;
        return undefined;
      }),
      http.post("*/_allauth/browser/v1/auth/code/confirm", () => {
        if (readInFlight) confirmedWhileRead = true;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(
      <>
        <SignInForm />
        <Reader />
      </>,
    );
    await waitFor(() => expect(readInFlight).toBe(true));
    await enterPhone(user);
    await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(confirmedWhileRead).toBe(false);
    answerRead();
    await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    expect(confirmedWhileRead).toBe(false);
  });

  it("another tab's sign-in hold also holds this tab's basket reads, which go out once it ends", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    hold.startSignInHold(); // as set by the sign-in tab (shared localStorage)
    const reads: number[] = [];
    server.use(
      http.get("*/api/v1/basket", () => {
        reads.push(Date.now());
        return undefined;
      }),
    );
    renderWithQuery(<Reader />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(reads).toHaveLength(0);
    hold.endSignInHold();
    expect(await screen.findByText(/reader: \d+/)).toBeInTheDocument();
    expect(reads).toHaveLength(1);
  });

  it("a slow read at submit does not use up the hold: it still covers the whole confirmation (review)", async () => {
    const hold = await import("@/features/cart/sign-in-hold");
    const start = new Date("2026-12-16T10:00:00Z").getTime();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(start);
    try {
      let answerRead!: () => void;
      let answerConfirm!: () => void;
      let held = false;
      let confirmReceived = false;
      server.use(
        http.get("*/api/v1/basket", async () => {
          if (held) return undefined;
          held = true;
          await new Promise<void>((resolve) => (answerRead = resolve));
          return undefined;
        }),
        http.post("*/_allauth/browser/v1/auth/code/confirm", async () => {
          confirmReceived = true;
          await new Promise<void>((resolve) => (answerConfirm = resolve));
          return undefined;
        }),
      );
      const user = userEvent.setup();
      renderWithQuery(
        <>
          <SignInForm />
          <Reader />
        </>,
      );
      await waitFor(() => expect(held).toBe(true));
      await enterPhone(user);
      await user.type(await screen.findByLabelText("6-digit code"), MOCK_SMS_CODE);
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      vi.setSystemTime(start + 14_000); // the read in flight answers after 14 s
      answerRead();
      await waitFor(() => expect(confirmReceived).toBe(true));
      vi.setSystemTime(start + 30_000); // the confirmation takes another 16 s
      expect(hold.isSignInHeld()).toBe(true);
      answerConfirm();
      await waitFor(() => expect(vi.mocked(navigateFully)).toHaveBeenCalled());
    } finally {
      vi.useRealTimers();
    }
  });
});


import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";

import { SearchBox } from "@/components/navigation/search-box";
import { server } from "@/mocks/node";

import { navigation, setNavigation } from "../support/next-navigation";
import { renderWithQuery } from "../support/render";

describe("SearchBox (FE-06)", () => {
  it("is a GET form to /shop that works without JavaScript", () => {
    renderWithQuery(<SearchBox />);
    const form = screen.getByRole("search");
    expect(form).toHaveAttribute("action", "/shop");
    expect(form).toHaveAttribute("method", "get");
    expect(within(form).getByRole("combobox", { name: "Search products" })).toHaveAttribute("name", "q");
  });

  it("keeps the current search on the shop page (UX-5), but not elsewhere", () => {
    setNavigation("/shop", "q=sukuma&category=mboga");
    const { unmount } = renderWithQuery(<SearchBox />);
    expect(screen.getByRole("combobox")).toHaveValue("sukuma");
    unmount();
    setNavigation("/meal-kits", "q=sukuma");
    renderWithQuery(<SearchBox />);
    expect(screen.getByRole("combobox")).toHaveValue("");
  });

  it("submits a cleaned term to /shop", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "  maziwa   & mayai {Enter}");
    expect(navigation.push).toHaveBeenCalledWith("/shop?q=maziwa%20%26%20mayai");
  });

  it("an empty search opens the whole shop", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(navigation.push).toHaveBeenCalledWith("/shop");
  });

  it("suggests products from the API after 2 characters; arrow keys and Enter pick one", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    const box = screen.getByRole("combobox");
    await user.type(box, "ma");
    const list = await screen.findByRole("listbox", { name: "Search suggestions" });
    expect(box).toHaveAttribute("aria-expanded", "true");
    const options = within(list).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(expect.arrayContaining(["Mangoes, 4 piecesMaembe"]));
    expect(screen.getByText(/suggestions?, use the arrow keys/)).toBeInTheDocument();

    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", options[0]!.id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(navigation.push).toHaveBeenCalledWith(`/shop?q=${encodeURIComponent(options[0]!.querySelector("span")!.textContent!)}`);
  });

  it("Escape closes the suggestions without clearing the box", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "nyanya");
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("combobox")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("combobox")).toHaveValue("nyanya");
  });

  it("does not call the API for a single character", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/products", () => {
        calls += 1;
        return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "m");
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toBe(0);
  });

  it("if suggestions fail, the box still searches normally", async () => {
    server.use(http.get("*/api/v1/products", () => HttpResponse.json({}, { status: 503 })));
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "sukuma");
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/shop?q=sukuma"));
  });
});

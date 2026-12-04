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

  it("does not call the API for a single character (checked after a real call, so it cannot pass by timing, QA-7)", async () => {
    const terms: string[] = [];
    server.use(
      http.get("*/api/v1/products", ({ request }) => {
        terms.push(new URL(request.url).searchParams.get("q") ?? "");
        return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    const box = screen.getByRole("combobox");
    await user.type(box, "ma");
    await waitFor(() => expect(terms).toEqual(["ma"]));
    await user.clear(box);
    await user.type(box, "m");
    await new Promise((r) => setTimeout(r, 400));
    expect(terms).toEqual(["ma"]);
  });

  it("if suggestions fail, the box still searches normally", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/products", () => {
        calls += 1;
        return HttpResponse.json({}, { status: 503 });
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "sukuma");
    await waitFor(() => expect(calls).toBeGreaterThan(0));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/No product names match/)).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/shop?q=sukuma"));
  });

  it("clicking a suggestion searches for it, and the pointer does not steal focus", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    const box = screen.getByRole("combobox");
    await user.type(box, "sukuma");
    const option = within(await screen.findByRole("listbox")).getAllByRole("option")[0]!;
    await user.click(option);
    expect(navigation.push).toHaveBeenCalledWith("/shop?q=Sukuma%20wiki%20bunch");
    expect(box).toHaveValue("Sukuma wiki bunch");
  });

  it("ArrowUp from the top wraps to the last suggestion", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    const box = screen.getByRole("combobox");
    await user.type(box, "ma");
    const options = within(await screen.findByRole("listbox")).getAllByRole("option");
    await user.keyboard("{ArrowUp}");
    expect(box).toHaveAttribute("aria-activedescendant", options[options.length - 1]!.id);
    await user.keyboard("{ArrowDown}");
    expect(box).toHaveAttribute("aria-activedescendant", options[0]!.id);
  });

  it("leaving the box closes the list; Enter without a highlighted option submits what was typed", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    const box = screen.getByRole("combobox");
    await user.type(box, "ma");
    await screen.findByRole("listbox");
    await user.tab();
    expect(box).toHaveAttribute("aria-expanded", "false");
    await user.click(box);
    await user.keyboard("{Enter}");
    expect(navigation.push).toHaveBeenCalledWith("/shop?q=ma");
  });

  it("the highlighted suggestion has a visible ink bar, not only a pale background (A11Y-2)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "ma");
    const options = within(await screen.findByRole("listbox")).getAllByRole("option");
    await user.keyboard("{ArrowDown}");
    expect(options[0]).toHaveClass("border-ink");
    expect(options[1]).toHaveClass("border-transparent");
  });

  it("says when no product names match, and still searches on Enter (UX-6)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    await user.type(screen.getByRole("combobox"), "zzqq");
    // Announced through the status region (the visible box is hidden from screen readers).
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("No product names match. Press Enter to search anyway."));
    await user.keyboard("{Enter}");
    expect(navigation.push).toHaveBeenCalledWith("/shop?q=zzqq");
  });

  it("clearing the box hides old suggestions at once (A11Y-7)", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SearchBox />);
    const box = screen.getByRole("combobox");
    await user.type(box, "ma");
    await screen.findByRole("listbox");
    await user.clear(box);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(box).toHaveAttribute("aria-expanded", "false");
  });
});

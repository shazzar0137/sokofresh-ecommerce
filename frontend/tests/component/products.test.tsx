import { screen, within } from "@testing-library/react";
import { renderWithQuery } from "../support/render";
import { describe, expect, it, vi } from "vitest";

import { PriceDisplay } from "@/components/products/price-display";
import { ProductCard } from "@/components/products/product-card";
import { DiscountBadge, OriginLine, StockNote } from "@/components/products/product-labels";

const NBSP = " ";

describe("PriceDisplay", () => {
  it("tells screen readers the old price with its currency, and hides the visual duplicate", () => {
    const { container } = renderWithQuery(<PriceDisplay price={30} wasPrice={50} />);
    expect(container.querySelector(".sr-only")?.textContent).toBe(`, was KES${NBSP}50`);
    const del = container.querySelector("del");
    expect(del).toHaveTextContent("50");
    expect(del).toHaveAttribute("aria-hidden", "true");
    // Card style: old price shown visually from the sm width only (mobile design).
    expect(del?.className).toContain("hidden");
    expect(del?.className).toContain("sm:inline");
  });

  it("uses the full currency for meal-kit style old prices", () => {
    const { container } = renderWithQuery(<PriceDisplay price={1472} wasPrice={1600} wasStyle="full" />);
    expect(container.querySelector("del")?.textContent).toBe(`KES${NBSP}1,600`);
  });

  it.each([null, undefined, 30, 25])("hides the old price when it is %s (not higher than the price)", (was) => {
    const { container } = renderWithQuery(<PriceDisplay price={30} wasPrice={was} />);
    expect(container.querySelector("del")).toBeNull();
  });

  it.each([-30, 12.5, Number.NaN])("shows 'Price unavailable' for an invalid price %s instead of crashing the page", (bad) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = renderWithQuery(<PriceDisplay price={bad} wasPrice={50} />);
    expect(container).toHaveTextContent("Price unavailable");
    expect(container).not.toHaveTextContent("KES");
    expect(consoleError).toHaveBeenCalled();
  });

  it("ignores an invalid old price", () => {
    const { container } = renderWithQuery(<PriceDisplay price={30} wasPrice={12.5} />);
    expect(container.querySelector("del")).toBeNull();
  });
});

describe("DiscountBadge", () => {
  it("shows the API's percentage", () => {
    renderWithQuery(<DiscountBadge percent={40} />);
    expect(screen.getByText("Save 40%")).toBeInTheDocument();
  });

  it.each([0, -5, Number.NaN])("renders nothing for %s", (percent) => {
    const { container } = renderWithQuery(<DiscountBadge percent={percent} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("StockNote", () => {
  it("warns with the number when stock is low", () => {
    renderWithQuery(<StockNote stock={{ status: "low", quantityLeft: 9 }} />);
    expect(screen.getByText("Only 9 left")).toBeInTheDocument();
  });
  it("still warns when low without a number", () => {
    renderWithQuery(<StockNote stock={{ status: "low", quantityLeft: null }} />);
    expect(screen.getByText("Only a few left")).toBeInTheDocument();
  });
  it("says sold out when out of stock", () => {
    renderWithQuery(<StockNote stock={{ status: "out_of_stock", quantityLeft: null }} />);
    expect(screen.getByText("Sold out")).toBeInTheDocument();
  });
  it("stays quiet when in stock", () => {
    const { container } = renderWithQuery(<StockNote stock={{ status: "in_stock", quantityLeft: null }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("OriginLine", () => {
  it("marks the Swahili name for correct pronunciation", () => {
    renderWithQuery(<OriginLine localName="Nyanya" origin="Kirinyaga" />);
    expect(screen.getByText("Nyanya")).toHaveAttribute("lang", "sw");
    expect(screen.getByText("from Kirinyaga")).toBeInTheDocument();
  });
  it("renders nothing without data", () => {
    const { container } = renderWithQuery(<OriginLine />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("ProductCard", () => {
  it("lays out the design's card content in reading order", () => {
    renderWithQuery(
      <ProductCard
        name="Tomatoes 1kg"
        localName="Nyanya"
        origin="Kirinyaga"
        price={120}
        wasPrice={150}
        discountPercent={20}
        stock={{ status: "low", quantityLeft: 9 }}
        tone="rose"
        media={<span aria-hidden="true">🍅</span>}
        action={<button type="button">Add</button>}
      />,
    );
    const card = screen.getByRole("article", { name: "Tomatoes 1kg" });
    expect(within(card).getByRole("heading", { level: 3, name: "Tomatoes 1kg" })).toBeInTheDocument();
    expect(card).toHaveTextContent(/Save 20%.*Tomatoes 1kg.*Nyanya.*from Kirinyaga.*Only 9 left.*KES.120, was KES.150.*Add/);
    expect(within(card).getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(card.querySelector(".bg-tile-rose")).not.toBeNull();
  });
});

describe("ProductCard language", () => {
  it("marks a Swahili product name", () => {
    renderWithQuery(
      <ProductCard
        name="Sukuma wiki bunch"
        nameLang="sw"
        price={30}
        stock={{ status: "in_stock", quantityLeft: null }}
        media={null}
      />,
    );
    expect(screen.getByRole("heading", { name: "Sukuma wiki bunch" })).toHaveAttribute("lang", "sw");
  });
});

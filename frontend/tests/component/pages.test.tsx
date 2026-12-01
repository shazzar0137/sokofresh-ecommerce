import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import BasketPage from "@/app/basket/page";
import RouteError from "@/app/error";
import NotFound, { metadata as notFoundMetadata } from "@/app/not-found";
import { HeroDelivery, HeroView } from "@/components/home/hero";
import { TrustStrip } from "@/components/home/trust-strip";
import { PlaceholderTestimonial, WhyUs } from "@/components/home/why-us";
import { mapZones } from "@/features/catalogue/mappers";
import { deliveryZones } from "@/mocks/fixtures/catalogue";

import { renderWithQuery } from "../support/render";

describe("Home page sections", () => {
  const zones = mapZones(deliveryZones);

  it("hero has one h1 with the design's headline, the area question and a link to the shop", () => {
    renderWithQuery(<HeroView delivery={<HeroDelivery zones={zones} />} />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Picked at dawn. At your gate by evening.");
    expect(screen.getByRole("group", { name: "Where should we deliver?" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start shopping" })).toHaveAttribute("href", "/shop");
  });

  it("does not make promises the business has not confirmed (D-4, D-5, D-16)", () => {
    const { container } = renderWithQuery(
      <>
        <HeroView delivery={<HeroDelivery zones={zones} />} />
        <TrustStrip payOnDelivery />
        <WhyUs payOnDelivery />
      </>,
    );
    expect(container).not.toHaveTextContent(/45 minutes|Live delivery tracking|Money back|order by 2pm/i);
    expect(container).toHaveTextContent("Track your order");
  });

  it("pay-on-delivery messages follow the store setting (A-5)", () => {
    const { container, rerender } = render(
      <>
        <TrustStrip payOnDelivery={false} />
        <WhyUs payOnDelivery={false} />
      </>,
    );
    expect(container).not.toHaveTextContent(/Pay when it arrives|Pay on delivery/);
    rerender(
      <>
        <TrustStrip payOnDelivery />
        <WhyUs payOnDelivery />
      </>,
    );
    expect(container).toHaveTextContent("Pay when it arrives");
    expect(screen.getByRole("heading", { name: "Pay on delivery" })).toBeInTheDocument();
  });

  it("the testimonial is visibly labelled as a placeholder (D-6)", () => {
    render(<PlaceholderTestimonial />);
    expect(screen.getByText(/Sample testimonial: placeholder, not a real customer/)).toBeInTheDocument();
    expect(document.querySelector("[data-placeholder-testimonial]")).not.toBeNull();
  });

  it("hero delivery: a message instead of the picker when zones are missing", () => {
    const { rerender } = render(<HeroDelivery zones={null} />);
    expect(screen.getByText(/couldn't load delivery areas/)).toBeInTheDocument();
    rerender(<HeroDelivery zones={[]} />);
    expect(screen.getByText("Delivery areas are being set up.")).toBeInTheDocument();
  });
});

describe("Basket and not-found pages", () => {
  it("basket placeholder says ordering is not open yet and links to the shop (UX-1)", () => {
    render(<BasketPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Your basket" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Online ordering opens soon" })).toBeInTheDocument();
    expect(screen.queryByText(/Products you add will appear here/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse the shop" })).toHaveAttribute("href", "/shop");
  });

  it("404 page explains and offers a way home", () => {
    render(<NotFound />);
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
  });

  it("404 page has its own browser title (WCAG 2.4.2)", () => {
    expect(notFoundMetadata.title).toBe("Page not found");
  });
});

describe("Route error boundary", () => {
  it("shows a friendly message and retries", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const retry = vi.fn();
    render(<RouteError error={new Error("database password=hunter2")} retry={retry} />);
    expect(screen.getByRole("alert")).not.toHaveTextContent("hunter2");
    screen.getByRole("button", { name: "Try again" }).click();
    expect(retry).toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
  });
});

import { screen, within } from "@testing-library/react";

import { renderWithQuery } from "../support/render";
import { describe, expect, it } from "vitest";

import { AnnouncementBar } from "@/components/layout/announcement-bar";
import { Section } from "@/components/layout/section";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";
import { BasketButton } from "@/components/navigation/basket-button";

describe("SiteHeader", () => {
  it("has the logo link home, a search form and the basket link", () => {
    renderWithQuery(<SiteHeader />);
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "SokoFresh home" })).toHaveAttribute("href", "/");

    const search = within(header).getByRole("search");
    expect(search).toHaveAttribute("action", "/shop");
    expect(search).toHaveAttribute("method", "get");
    const box = within(search).getByRole("combobox", { name: "Search products" });
    expect(box).toHaveAttribute("name", "q");
    expect(box).toHaveAttribute("maxlength", "100");
    expect(within(search).getByRole("button", { name: "Search" })).toHaveAttribute("type", "submit");

    expect(within(header).getByRole("link", { name: "Basket" })).toHaveAttribute("href", "/basket");
  });

  it("follows the phone layout in Tab order: logo, account, basket, delivery area, search, then Shop and Meal kits (UX-7)", () => {
    renderWithQuery(<SiteHeader deliveryArea={<button type="button">Delivery area: Kilimani</button>} />);
    const header = screen.getByRole("banner");
    const order = [...header.querySelectorAll("a[href], input, button")].map(
      (el) => el.getAttribute("aria-label") ?? el.getAttribute("name") ?? el.textContent,
    );
    expect(order).toEqual(["SokoFresh home", "Account", "Basket", "Delivery area: Kilimani", "q", "Search", "Shop", "Meal kits"]);
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Shop" })).toHaveAttribute("href", "/shop");
    expect(within(nav).getByRole("link", { name: "Meal kits" })).toHaveAttribute("href", "/meal-kits");
  });

  it("shows a staff notice from store settings", () => {
    renderWithQuery(<SiteHeader notice="Closed on Madaraka Day" />);
    expect(screen.getByRole("note")).toHaveTextContent("Closed on Madaraka Day");
  });

  it("shows announcements only when given (store settings, Phase 4)", () => {
    const { rerender } = renderWithQuery(<SiteHeader />);
    expect(screen.queryByRole("list", { name: "Store announcements" })).not.toBeInTheDocument();
    rerender(<SiteHeader announcements={["Free delivery from KES 1,500", "Pay on delivery with M-Pesa"]} />);
    expect(within(screen.getByRole("list", { name: "Store announcements" })).getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("BasketButton", () => {
  it.each([
    [undefined, "Basket"],
    [0, "Basket, 0 items"],
    [1, "Basket, 1 item"],
    [3, "Basket, 3 items"],
  ])("count %s is announced as %j", (count, name) => {
    renderWithQuery(<BasketButton count={count} />);
    expect(screen.getByRole("link", { name })).toBeInTheDocument();
  });
});

describe("AnnouncementBar", () => {
  it("always shows the decorative flag stripe, hidden from screen readers", () => {
    const { container } = renderWithQuery(<AnnouncementBar />);
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(container).toHaveTextContent("");
  });
});

describe("SkipLink", () => {
  it("targets the main content", () => {
    renderWithQuery(<SkipLink />);
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main-content");
  });

  it("keeps its padding when it becomes visible on focus (focus:not-sr-only resets padding)", () => {
    renderWithQuery(<SkipLink />);
    const cls = screen.getByRole("link").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["focus:not-sr-only", "focus:px-4", "focus:py-3"]));
  });
});

describe("Section", () => {
  it("labels the section by its heading", () => {
    renderWithQuery(
      <Section id="kits" title="Tonight's plate, one tap" subtitle="Pick the meal.">
        content
      </Section>,
    );
    expect(screen.getByRole("region", { name: "Tonight's plate, one tap" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveAttribute("id", "kits-title");
  });
});

describe("SiteFooter", () => {
  it("marks the Swahili tagline", () => {
    renderWithQuery(<SiteFooter />);
    expect(screen.getByText("Karibu. Chakula kizuri, bei nzuri.")).toHaveAttribute("lang", "sw");
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });

  it("shows only the contact details staff have set, with working links", () => {
    renderWithQuery(
      <SiteFooter
        info={{
          storeName: "SokoFresh",
          tagline: null,
          supportPhone: "+254 711 000 000",
          whatsappPhone: null,
          supportEmail: null,
          openingHours: "Open daily 6am to 9pm",
          announcement: null,
          heroHeading: null,
          heroSubheading: null,
          freeDeliveryThreshold: null,
          allowPayNow: true,
          allowPayOnDelivery: true,
    paymentHoldMinutes: 30,
        }}
      />,
    );
    const contacts = screen.getByRole("list", { name: "Contact us" });
    expect(within(contacts).getAllByRole("listitem")).toHaveLength(1);
    expect(within(contacts).getByRole("link", { name: "+254 711 000 000" })).toHaveAttribute("href", "tel:+254711000000");
    expect(screen.getByText("Open daily 6am to 9pm")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Footer" })).toBeInTheDocument();
  });

  it("makes links only from values that give a safe, working link (SEC-3)", () => {
    const base = {
      storeName: "SokoFresh", tagline: null, openingHours: null, announcement: null, heroHeading: null, heroSubheading: null,
      freeDeliveryThreshold: null, allowPayNow: true, allowPayOnDelivery: true,
    paymentHoldMinutes: 30,
    };
    renderWithQuery(<SiteFooter info={{ ...base, whatsappPhone: "call us!", supportPhone: "javascript:alert(1)", supportEmail: "a@b.co?bcc=x@evil.test" }} />);
    expect(screen.queryByRole("list", { name: "Contact us" })).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="javascript"], a[href*="bcc"], a[href="https://wa.me/"]')).toBeNull();
  });

  it("links WhatsApp with the international number wa.me needs, whatever the format staff typed (A11Y-2)", () => {
    const base = {
      storeName: "SokoFresh", tagline: null, openingHours: null, announcement: null, heroHeading: null, heroSubheading: null,
      freeDeliveryThreshold: null, allowPayNow: true, allowPayOnDelivery: true, supportPhone: null, supportEmail: null, paymentHoldMinutes: 30,
    };
    const { rerender } = renderWithQuery(<SiteFooter info={{ ...base, whatsappPhone: "0712 345 678" }} />);
    expect(screen.getByRole("link", { name: "0712 345 678" })).toHaveAttribute("href", "https://wa.me/254712345678");
    rerender(<SiteFooter info={{ ...base, whatsappPhone: "020 123 4567" }} />);
    expect(screen.queryByRole("list", { name: "Contact us" })).not.toBeInTheDocument();
  });

  it("does not publish the design's placeholder contact details (D-7)", () => {
    renderWithQuery(<SiteFooter />);
    expect(screen.getByRole("contentinfo")).not.toHaveTextContent(/0700 000 000|000000/);
  });
});

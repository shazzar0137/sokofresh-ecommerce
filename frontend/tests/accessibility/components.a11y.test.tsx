import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import BasketPage from "@/app/basket/page";
import NotFound from "@/app/not-found";
import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { PhoneField } from "@/components/forms/phone-field";
import { TextField } from "@/components/forms/text-field";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";
import { HeroDelivery, HeroView } from "@/components/home/hero";
import { TrustStrip } from "@/components/home/trust-strip";
import { WhyUs } from "@/components/home/why-us";
import { MealKitGrid } from "@/components/meal-kits/meal-kit-card";
import { ProductGrid } from "@/components/products/catalogue-product-card";
import { CategoryTabs } from "@/components/products/category-tabs";
import { DemoDataNotice } from "@/components/common/demo-data-banner";
import { mapCategory, mapMealKits, mapProducts, mapZone } from "@/features/catalogue/mappers";
import { DeliveryAreaPicker } from "@/features/delivery/delivery-area-picker";
import { categories, deliveryZones, mealKits, products } from "@/mocks/fixtures/catalogue";
import { ProductCard } from "@/components/products/product-card";
import { Button } from "@/components/ui/button";

import { axeViolations, describeViolations } from "../support/axe";
import { renderWithQuery } from "../support/render";

const opts = { allowedImageOrigins: [] };
const zones = deliveryZones.map(mapZone);

const cases: [string, React.ReactElement][] = [
  ["SiteHeader", <SiteHeader key="h" announcements={["Free delivery over KES 1,500"]} basketCount={2} />],
  ["SiteFooter", <SiteFooter key="f" />],
  ["SkipLink", <SkipLink key="s" />],
  ["Buttons", <div key="b"><Button>Add</Button><Button variant="outline" disabled>Disabled</Button></div>],
  ["TextField with error", <TextField key="t" label="Landmark" hint="Near your gate" error="Too long" />],
  ["PhoneField", <PhoneField key="p" />],
  ["LoadingState", <LoadingState key="l" />],
  ["EmptyState", <EmptyState key="e" title="Nothing here" description="Try again later." />],
  ["ErrorState", <ErrorState key="er" onRetry={() => {}} />],
  [
    "ProductCard",
    <ProductCard
      key="pc"
      name="Sukuma wiki bunch"
      localName="Kale"
      localNameLang="en"
      origin="Kinangop"
      price={30}
      wasPrice={50}
      discountPercent={40}
      stock={{ status: "low", quantityLeft: 9 }}
      media={<span aria-hidden="true">🥬</span>}
      action={<Button size="sm">Add</Button>}
    />,
  ],
  ["Hero with delivery area", <HeroView key="hero" delivery={<HeroDelivery zones={zones} />} />],
  ["Trust strip", <TrustStrip key="ts" payOnDelivery />],
  ["Why us + placeholder testimonial", <WhyUs key="why" payOnDelivery />],
  ["Product grid (all card states)", <ProductGrid key="pg" products={mapProducts(products, opts)} label="Products" />],
  ["Meal kits (available and sold out)", <MealKitGrid key="mk" kits={mapMealKits(mealKits, opts)} label="Meal kits" />],
  [
    "Category tabs",
    <CategoryTabs key="ct" categories={categories.flatMap((c) => mapCategory(c) ?? [])} activeSlug="mboga" hrefFor={(s) => `/shop?category=${s}`} />,
  ],
  ["Demo-data notice", <DemoDataNotice key="dd" show />],
  ["Basket page", <BasketPage key="basket" />],
  ["Not-found page", <NotFound key="nf" />],
];

describe("axe-core accessibility scan (WCAG 2.2 A/AA)", () => {
  it.each(cases)("%s has no violations", async (_name, ui) => {
    const { container } = renderWithQuery(ui);
    const violations = await axeViolations(container);
    expect(violations, describeViolations(violations)).toEqual([]);
  });
});

describe("axe-core on open dialogs", () => {
  it("the delivery-area dialog has no violations", async () => {
    const user = userEvent.setup();
    renderWithQuery(<DeliveryAreaPicker zones={zones} />);
    await user.click(document.querySelector("button")!);
    await screen.findByRole("dialog");
    const violations = await axeViolations(document.body);
    expect(violations, describeViolations(violations)).toEqual([]);
  });
});

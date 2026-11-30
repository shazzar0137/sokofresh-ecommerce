import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { MealKitCard, MealKitGrid } from "@/components/meal-kits/meal-kit-card";
import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { CatalogueProductCard, ProductGrid } from "@/components/products/catalogue-product-card";
import { CategoryTabs } from "@/components/products/category-tabs";
import { mapCategory, mapMealKits, mapProducts } from "@/features/catalogue/mappers";
import { categories, mealKits, products } from "@/mocks/fixtures/catalogue";

const options = { allowedImageOrigins: ["https://media.example.test"] };
const models = mapProducts(products, options);
const bySlug = (slug: string) => models.find((m) => m.slug === slug)!;

describe("CatalogueProductCard", () => {
  it("shows the design's content in order: badge, names, origin, stock, price", () => {
    render(<CatalogueProductCard product={bySlug("tomatoes-1kg")} />);
    const card = screen.getByRole("article", { name: "Tomatoes 1kg" });
    expect(card).toHaveTextContent(/Save 20%.*Tomatoes 1kg.*Nyanya.*from Kirinyaga.*Only 9 left.*KES.120, was KES.150/);
    expect(within(card).getByText("Nyanya")).toHaveAttribute("lang", "sw");
  });

  it("names the product in the Add button (A11Y-3)", () => {
    render(<CatalogueProductCard product={bySlug("sukuma-wiki")} />);
    expect(screen.getByRole("button", { name: "Add Sukuma wiki bunch to basket" })).toBeEnabled();
  });

  it("disables Add for a sold-out product and says so", () => {
    render(<CatalogueProductCard product={bySlug("ripe-bananas")} />);
    const card = screen.getByRole("article", { name: "Ripe bananas" });
    expect(within(card).getByRole("button", { name: "Ripe bananas is sold out" })).toBeDisabled();
    expect(within(card).getAllByText("Sold out").length).toBeGreaterThan(0);
  });

  it("warns 'Only a few left' when low without a number", () => {
    render(<CatalogueProductCard product={bySlug("mangoes-4")} />);
    expect(screen.getByText("Only a few left")).toBeInTheDocument();
  });

  it("shows the unit only when the name doesn't already say it", () => {
    const { rerender } = render(<CatalogueProductCard product={bySlug("fresh-milk-1l")} />);
    expect(screen.getByText("Per 1 litre")).toBeInTheDocument();
    rerender(<CatalogueProductCard product={bySlug("tomatoes-1kg")} />);
    expect(screen.queryByText(/^Per /)).not.toBeInTheDocument();
  });

  it("never shows a 'was' price that is not higher than the price", () => {
    render(<CatalogueProductCard product={bySlug("fresh-milk-1l")} />);
    const card = screen.getByRole("article", { name: "Fresh milk 1L" });
    expect(card).not.toHaveTextContent(/was|Save/);
  });

  it("uses a decorative category drawing when there is no photo", () => {
    const { container } = render(<CatalogueProductCard product={bySlug("sukuma-wiki")} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg[aria-hidden='true']")).not.toBeNull();
  });

  it("renders an allowed photo with the API's alt text", () => {
    const withImage = { ...bySlug("sukuma-wiki"), image: { url: "https://media.example.test/s.webp", alt: "A bunch of sukuma", width: 800, height: 600 } };
    render(<CatalogueProductCard product={withImage} />);
    expect(screen.getByRole("img", { name: "A bunch of sukuma" })).toBeInTheDocument();
  });

  it("puts products in a labelled list", () => {
    render(<ProductGrid products={models} label="Featured products" />);
    expect(within(screen.getByRole("list", { name: "Featured products" })).getAllByRole("listitem")).toHaveLength(5);
  });
});

describe("AddToBasketButton until the basket exists (Phase 5)", () => {
  it("never reports success: it says nothing was added, in a live region", async () => {
    const user = userEvent.setup();
    render(<AddToBasketButton itemName="Tomatoes 1kg" />);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Add Tomatoes 1kg to basket" }));
    expect(status).toHaveTextContent("Ordering opens soon. Nothing was added");
    expect(screen.getByRole("button", { name: "Add Tomatoes 1kg to basket" })).toHaveAccessibleDescription(/Nothing was added/);
    expect(document.body).not.toHaveTextContent(/added to (your )?basket/i);
  });

  it("works from the keyboard", async () => {
    const user = userEvent.setup();
    render(<AddToBasketButton itemName="Tomatoes 1kg" />);
    await user.tab();
    expect(screen.getByRole("button", { name: "Add Tomatoes 1kg to basket" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Nothing was added");
  });
});

describe("CategoryTabs (FE-03)", () => {
  const models = categories.flatMap((c) => mapCategory(c) ?? []);
  const hrefFor = (slug: string | null) => (slug ? `/shop?category=${slug}` : "/shop");

  it("lists All plus every API category as links, Swahili names marked", () => {
    render(<CategoryTabs categories={models} activeSlug={null} hrefFor={hrefFor} />);
    const nav = screen.getByRole("navigation", { name: "Product categories" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/shop", ...categories.map((c) => `/shop?category=${c.slug}`)]);
    expect(within(nav).getByText("Mboga")).toHaveAttribute("lang", "sw");
    expect(within(nav).getByRole("link", { name: "Mboga (Vegetables)" })).toBeInTheDocument();
  });

  it("marks the active category with aria-current", () => {
    render(<CategoryTabs categories={models} activeSlug="matunda" hrefFor={hrefFor} />);
    expect(screen.getByRole("link", { name: "Matunda (Fruit)" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "All" })).not.toHaveAttribute("aria-current");
  });
});

describe("MealKitCard (FE-10, FE-11)", () => {
  const [ugali, fruitBowl] = mapMealKits(mealKits, options);

  it("lists items with quantities and shows the backend's saving", () => {
    render(<MealKitCard kit={ugali!} />);
    const card = screen.getByRole("article", { name: "Ugali na sukuma" });
    const items = within(within(card).getByRole("list", { name: "In the Ugali na sukuma kit" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["Maize flour 2kg", "3 × Sukuma wiki bunch"]);
    expect(card).toHaveTextContent(/KES.360, was KES.400/);
    expect(card).toHaveTextContent(/Save KES.40 on buying the items separately \(KES.400\)/);
    expect(within(card).getByRole("button", { name: "Add whole kit the Ugali na sukuma kit to basket" })).toBeEnabled();
  });

  it("shows no comparison without a saving, names the sold-out item and disables the button", () => {
    render(<MealKitCard kit={fruitBowl!} />);
    const card = screen.getByRole("article", { name: "Fruit bowl" });
    expect(card).not.toHaveTextContent(/was|Save/);
    expect(card).toHaveTextContent("Not available right now: Ripe bananas is sold out.");
    expect(within(card).getByText(/\(sold out\)/)).toBeInTheDocument();
    expect(within(card).getByRole("button")).toBeDisabled();
  });

  it("cycles the design's three panel colours", () => {
    render(<MealKitGrid kits={[ugali!, fruitBowl!, ugali!]} label="Meal kits" />);
    const articles = screen.getAllByRole("article");
    expect(articles[0]).toHaveClass("bg-brand");
    expect(articles[1]).toHaveClass("bg-ink");
    expect(articles[2]).toHaveClass("bg-accent");
  });
});

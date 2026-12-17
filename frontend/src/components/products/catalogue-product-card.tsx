import type { ProductCardModel } from "@/features/catalogue/mappers";

import { AddToBasketButton } from "./add-to-basket-button";
import { ProductCard } from "./product-card";
import { ProductImage } from "./product-image";

/** A product card filled from the catalogue mapper's model (FE-04, FE-05). */
export function CatalogueProductCard({
  product,
  headingLevel = 3,
  priorityImage = false,
}: {
  product: ProductCardModel;
  headingLevel?: 2 | 3;
  priorityImage?: boolean;
}) {
  return (
    <ProductCard
      name={product.name}
      localName={product.localName ?? undefined}
      localNameLang="sw"
      origin={product.origin ?? undefined}
      unit={product.unit || undefined}
      price={product.price}
      wasPrice={product.wasPrice}
      discountPercent={product.discountPercent}
      stock={product.stock}
      tone={product.tone}
      headingLevel={headingLevel}
      isDemo={product.isDemo}
      href={`/products/${product.slug}`}
      media={<ProductImage image={product.image} categorySlug={product.categorySlug} priority={priorityImage} />}
      action={
        <AddToBasketButton
          slug={product.slug}
          kind="product"
          itemName={product.name}
          soldOut={product.stock.status === "out_of_stock"}
          className="w-full sm:w-auto"
        />
      }
    />
  );
}

/**
 * Responsive grid: 2 columns on phones, 3 on tablets, 4–5 on desktop (design
 * p1/p2). On phones the column width is in rem, so with large system text
 * (e.g. Android font size 200%) the grid falls back to one column instead of
 * clipping product names (WCAG 1.4.4, review A11Y-3).
 */
export function ProductGrid({
  products,
  label,
  headingLevel = 3,
  prioritiseFirst = 0,
}: {
  products: readonly ProductCardModel[];
  label: string;
  headingLevel?: 2 | 3;
  prioritiseFirst?: number;
}) {
  return (
    <ul
      aria-label={label}
      // Columns are sized in rem, not fixed counts per width, so enlarged text
      // gets fewer, wider cards instead of clipped prices (WCAG 1.4.4; Phase 4
      // integration review A11Y-1). At default text size this gives the design's
      // 3 / 4 / 5 columns at 768 / 1024 / 1280 px.
      className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-3 sm:gap-4 md:grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]"
    >
      {products.map((product, index) => (
        <li key={product.slug}>
          <CatalogueProductCard product={product} headingLevel={headingLevel} priorityImage={index < prioritiseFirst} />
        </li>
      ))}
    </ul>
  );
}

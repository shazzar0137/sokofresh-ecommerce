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
      media={<ProductImage image={product.image} categorySlug={product.categorySlug} priority={priorityImage} />}
      action={<AddToBasketButton itemName={product.name} soldOut={product.stock.status === "out_of_stock"} />}
    />
  );
}

/** Responsive grid: 2 columns on phones, 3 on tablets, 5 on desktop (design p1/p2). */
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
    <ul aria-label={label} className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {products.map((product, index) => (
        <li key={product.slug}>
          <CatalogueProductCard product={product} headingLevel={headingLevel} priorityImage={index < prioritiseFirst} />
        </li>
      ))}
    </ul>
  );
}

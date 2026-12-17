import Link from "next/link";
import { notFound } from "next/navigation";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState } from "@/components/common/states";
import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { PriceDisplay } from "@/components/products/price-display";
import { ProductImage } from "@/components/products/product-image";
import { DiscountBadge, OriginLine, StockNote } from "@/components/products/product-labels";
import { Button } from "@/components/ui/button";
import { mapProductDetail, type ProductDetailModel } from "@/features/catalogue/mappers";
import { fetchProduct } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";
import { TILE_TONES } from "@/features/catalogue/tile-tones";
import { cn } from "@/lib/utils";

const SLUG = /^[-a-zA-Z0-9_]+$/;

/**
 * The product page's content (D-084), rendered on the server from the
 * 30-second shared cache, like the shop. States:
 * - unknown or hidden product (404) → the route's not-found page;
 * - the API fails → an error with "Try again" (the same address);
 * - a record the mapper refuses (e.g. an invalid price) → "can't be shown";
 * - sold out → the Add button says so and is disabled (stock wording D-079,
 *   the same StockNote as the cards).
 */
export async function ProductDetailView({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const result = await load(() => fetchProduct(slug));
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return (
      <ErrorState
        error={result.error}
        title="We couldn’t load this product"
        headingLevel={1}
        action={
          <Button asChild variant="outline">
            <Link href={`/products/${slug}`}>Try again</Link>
          </Button>
        }
      />
    );
  }
  const product = mapProductDetail(result.data, serverMapOptions());
  if (!product) {
    return (
      <EmptyState
        title="This product can’t be shown right now"
        headingLevel={1}
        description="Its details are being updated. Please look again later."
        action={
          <Button asChild variant="outline">
            <Link href="/shop">Go to the shop</Link>
          </Button>
        }
      />
    );
  }
  return <ProductDetailLayout product={product} />;
}

function ProductDetailLayout({ product }: { product: ProductDetailModel }) {
  const showUnit = product.unit && !product.name.toLocaleLowerCase().includes(product.unit.toLocaleLowerCase());
  return (
    <article aria-labelledby="product-name" className="grid gap-8 md:grid-cols-2 md:gap-10">
      <div className="flex flex-col gap-3">
        <div className={cn("relative flex aspect-square items-center justify-center overflow-hidden rounded-card", TILE_TONES[product.tone])}>
          {product.discountPercent ? <DiscountBadge percent={product.discountPercent} className="absolute top-3 left-3 z-10" /> : null}
          <ProductImage
            image={product.image}
            categorySlug={product.categorySlug}
            sizes="(min-width: 1280px) 600px, (min-width: 768px) 50vw, 100vw"
            priority
            className={product.image ? undefined : "size-24 md:size-28"}
          />
        </div>
        {product.moreImages.length > 0 ? (
          <ul aria-label="More photos" className="grid grid-cols-4 gap-2">
            {product.moreImages.map((image) => (
              <li key={image.url} className={cn("relative aspect-square overflow-hidden rounded-control", TILE_TONES[product.tone])}>
                <ProductImage image={image} sizes="(min-width: 768px) 12vw, 25vw" />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <h1 id="product-name" className="font-display text-h1 font-extrabold wrap-anywhere text-ink">
          {product.name}
        </h1>
        <OriginLine localName={product.localName ?? undefined} localNameLang="sw" origin={product.origin ?? undefined} />
        {showUnit ? <p className="text-small text-ink-muted">Per {product.unit}</p> : null}
        <StockNote stock={product.stock} />
        {product.isDemo ? <p className="text-small font-semibold text-ink-muted">Sample price (demo data)</p> : null}
        <div className="mt-3 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <PriceDisplay price={product.price} wasPrice={product.wasPrice} wasStyle="full" size="lg" />
          <AddToBasketButton
            slug={product.slug}
            kind="product"
            itemName={product.name}
            soldOut={product.stock.status === "out_of_stock"}
            className="w-full sm:w-auto"
          />
        </div>

        {product.description ? (
          <section aria-labelledby="about-product" className="mt-6">
            <h2 id="about-product" className="font-display text-h3 font-extrabold text-ink">
              About this product
            </h2>
            <p className="mt-2 max-w-prose text-body whitespace-pre-line text-ink">{product.description}</p>
          </section>
        ) : null}

        {product.source ? (
          <section aria-labelledby="product-source" className="mt-6 rounded-card bg-tint p-4">
            <h2 id="product-source" className="font-display text-h3 font-extrabold text-ink">
              {product.source.kind === "farm" ? "From the farm" : "From the supplier"}
            </h2>
            <p className="mt-1 font-semibold text-ink">{product.source.name}</p>
            {product.source.location ? <p className="text-small text-ink-muted">{product.source.location}</p> : null}
            {product.source.story ? <p className="mt-2 max-w-prose text-body whitespace-pre-line text-ink">{product.source.story}</p> : null}
          </section>
        ) : null}

        {product.categorySlug && product.categoryName ? (
          <p className="mt-6 text-small">
            <Link href={`/shop?category=${encodeURIComponent(product.categorySlug)}`} className="font-semibold text-primary underline-offset-4 hover:underline">
              More from {product.categoryName}
            </Link>
          </p>
        ) : null}
      </div>
    </article>
  );
}

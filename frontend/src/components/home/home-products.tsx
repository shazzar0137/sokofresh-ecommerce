import Link from "next/link";
import { Suspense } from "react";

import { ErrorState } from "@/components/common/error-state";
import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { CategoryTabs } from "@/components/products/category-tabs";
import { ProductGrid } from "@/components/products/catalogue-product-card";
import { Button } from "@/components/ui/button";
import { HOME_PRODUCT_QUERY } from "@/features/catalogue/home-queries";
import { mapCategory, mapProducts, type CategoryModel } from "@/features/catalogue/mappers";
import { fetchCategories, fetchProducts } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";

/**
 * "Fresh from the soko" (design p1, FE-02/FE-03): category tabs and the
 * featured products. On the home page the tabs open the shop filtered by
 * that category, so the filter lives in the shop's address.
 */
export function HomeProducts() {
  return (
    <section aria-labelledby="products-title" className="bg-tint py-12 md:py-16">
      <PageContainer>
        <h2 id="products-title" className="font-display text-h1 font-extrabold text-ink">
          Fresh from the soko
        </h2>
        <p className="mt-2 mb-5 text-sub text-ink-muted">
          Prices today. Stock is limited because we only buy what the farmers harvested this morning.
        </p>
        <Suspense fallback={<LoadingState label="Loading products" rows={4} />}>
          <LoadedHomeProducts />
        </Suspense>
      </PageContainer>
    </section>
  );
}

export function categoryHref(slug: string | null): string {
  return slug ? `/shop?category=${encodeURIComponent(slug)}` : "/shop";
}

/** Exported for tests. */
export async function LoadedHomeProducts() {
  const [categories, products] = await Promise.all([load(fetchCategories), load(() => fetchProducts(HOME_PRODUCT_QUERY))]);
  const categoryModels: CategoryModel[] = categories.ok ? categories.data.flatMap((c) => mapCategory(c) ?? []) : [];
  return (
    <div className="flex flex-col gap-5">
      {categoryModels.length > 0 ? <CategoryTabs categories={categoryModels} activeSlug={null} hrefFor={categoryHref} /> : null}
      {products.ok ? (
        <HomeProductList products={mapProducts(products.data.results, serverMapOptions())} total={products.data.count} />
      ) : (
        <ErrorState error={products.error} title="Products are unavailable" headingLevel={3} />
      )}
    </div>
  );
}

function HomeProductList({ products, total }: { products: ReturnType<typeof mapProducts>; total: number }) {
  if (products.length === 0) {
    return <p className="rounded-card bg-card p-6 text-sub text-ink-muted">Today’s produce is on its way. Check back soon.</p>;
  }
  return (
    <>
      <ProductGrid products={products} label="Featured products" />
      {total > products.length ? (
        <Button asChild variant="outline" className="self-center">
          <Link href="/shop">See all {total} products</Link>
        </Button>
      ) : null}
    </>
  );
}

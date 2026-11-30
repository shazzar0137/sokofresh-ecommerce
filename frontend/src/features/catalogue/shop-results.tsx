import Link from "next/link";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState } from "@/components/common/states";
import { CategoryTabs } from "@/components/products/category-tabs";
import { ProductGrid } from "@/components/products/catalogue-product-card";
import { Button } from "@/components/ui/button";
import { mapCategory, mapProducts, type CategoryModel } from "@/features/catalogue/mappers";
import { fetchCategories, fetchProducts, type ProductPage } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";
import {
  ORDERING_LABELS,
  ORDERINGS,
  parseShopParams,
  SEARCH_MIN_LENGTH,
  SHOP_PAGE_SIZE,
  shopHref,
  type RawSearchParams,
  type ShopParams,
} from "@/features/catalogue/shop-params";
import { cn } from "@/lib/utils";

/**
 * The shop page's results (server component): reads the address, asks the
 * API, and renders the grid or the right empty/error state. In its own module
 * so tests can render it with mock API responses.
 */
export async function ShopResults({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const params = parseShopParams(await searchParams);
  const query = {
    ...(params.q ? { q: params.q } : {}),
    ...(params.category ? { category: params.category } : {}),
    ...(params.ordering !== "featured" ? { ordering: params.ordering } : {}),
    ...(params.page > 1 ? { page: params.page } : {}),
    page_size: SHOP_PAGE_SIZE,
  };
  const [categoriesResult, productsResult] = await Promise.all([load(fetchCategories), load(() => fetchProducts(query))]);
  const categories: CategoryModel[] = categoriesResult.ok ? categoriesResult.data.flatMap((c) => mapCategory(c) ?? []) : [];
  const activeCategory = categories.find((c) => c.slug === params.category) ?? null;

  return (
    <div className="flex flex-col gap-5">
      {categories.length > 0 ? (
        <CategoryTabs
          categories={categories}
          activeSlug={params.category}
          hrefFor={(slug) => shopHref(params, { category: slug })}
        />
      ) : null}
      {params.queryTooShort ? (
        <p role="status" className="rounded-control bg-tint px-4 py-3 text-small text-ink">
          Type at least {SEARCH_MIN_LENGTH} letters to search. Showing all products instead.
        </p>
      ) : null}
      {productsResult.ok ? (
        <Results params={params} page={productsResult.data} activeCategory={activeCategory} categoriesKnown={categoriesResult.ok} />
      ) : (
        <ShopError params={params} status={productsResult.error.status} error={productsResult.error} />
      )}
    </div>
  );
}

function Results({
  params,
  page,
  activeCategory,
  categoriesKnown,
}: {
  params: ShopParams;
  page: ProductPage;
  activeCategory: CategoryModel | null;
  categoriesKnown: boolean;
}) {
  const products = mapProducts(page.results, serverMapOptions());
  const totalPages = Math.max(1, Math.ceil(page.count / SHOP_PAGE_SIZE));
  const unknownCategory = params.category !== null && categoriesKnown && activeCategory === null;

  if (products.length === 0) {
    return <NoResults params={params} activeCategory={activeCategory} unknownCategory={unknownCategory} />;
  }

  const summary = [
    `${page.count} ${page.count === 1 ? "product" : "products"}`,
    params.q ? `for “${params.q}”` : null,
    activeCategory ? `in ${activeCategory.localName}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        {/* Announced after a search or filter change (the page title stays "Shop"). */}
        <p role="status" className="text-sub text-ink">
          {summary}
          {totalPages > 1 ? <span className="text-ink-muted">, page {params.page} of {totalPages}</span> : null}
        </p>
        <SortLinks params={params} />
      </div>
      <ProductGrid products={products} label={params.q ? `Search results for ${params.q}` : "Products"} headingLevel={2} prioritiseFirst={2} />
      {totalPages > 1 ? <Pagination params={params} totalPages={totalPages} /> : null}
    </>
  );
}

function SortLinks({ params }: { params: ShopParams }) {
  return (
    <nav aria-label="Sort products">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small">
        <li className="text-ink-muted">Sort:</li>
        {ORDERINGS.map((ordering) => {
          const active = ordering === params.ordering;
          return (
            <li key={ordering}>
              <Link
                href={shopHref(params, { ordering })}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center underline-offset-4 md:min-h-8",
                  active ? "font-bold text-ink" : "text-brand underline hover:no-underline",
                )}
              >
                {ORDERING_LABELS[ordering]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Pagination({ params, totalPages }: { params: ShopParams; totalPages: number }) {
  const prev = params.page > 1 ? shopHref(params, { page: params.page - 1 }) : null;
  const next = params.page < totalPages ? shopHref(params, { page: params.page + 1 }) : null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-center gap-4">
      {prev ? (
        <Button asChild variant="outline">
          <Link href={prev} rel="prev">
            Previous page
          </Link>
        </Button>
      ) : null}
      <span className="text-small text-ink-muted">
        Page {params.page} of {totalPages}
      </span>
      {next ? (
        <Button asChild variant="outline">
          <Link href={next} rel="next">
            Next page
          </Link>
        </Button>
      ) : null}
    </nav>
  );
}

const EXAMPLE_SEARCHES = ["sukuma", "nyanya", "mangoes", "unga"];

function NoResults({
  params,
  activeCategory,
  unknownCategory,
}: {
  params: ShopParams;
  activeCategory: CategoryModel | null;
  unknownCategory: boolean;
}) {
  if (unknownCategory) {
    return (
      <EmptyState
        title="We couldn’t find that category"
        description="It may have been renamed. Browse all products instead."
        action={
          <Button asChild variant="outline">
            <Link href={shopHref(params, { category: null })}>See all products</Link>
          </Button>
        }
      />
    );
  }
  if (params.q) {
    return (
      <EmptyState
        title={`No products match “${params.q}”${activeCategory ? ` in ${activeCategory.localName}` : ""}`}
        description={
          <>
            <p>Check the spelling, or try the English or Swahili name.</p>
            <p className="mt-3">Try:</p>
            <ul aria-label="Suggested searches" className="mt-2 flex flex-wrap justify-center gap-2">
              {EXAMPLE_SEARCHES.map((term) => (
                <li key={term}>
                  <Link
                    href={shopHref(params, { q: term, category: null })}
                    className="inline-flex min-h-11 items-center rounded-pill border-2 border-border-strong bg-card px-4 font-semibold text-ink hover:bg-tint"
                  >
                    {term}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {activeCategory ? (
              <Button asChild variant="outline">
                <Link href={shopHref(params, { category: null })}>Search all categories</Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link href="/shop">Clear search</Link>
            </Button>
          </div>
        }
      />
    );
  }
  return (
    <EmptyState
      title={activeCategory ? `Nothing in ${activeCategory.localName} right now` : "No products right now"}
      description="Today’s produce may still be on its way. Check back soon."
      action={
        activeCategory ? (
          <Button asChild variant="outline">
            <Link href={shopHref(params, { category: null })}>See all products</Link>
          </Button>
        ) : undefined
      }
    />
  );
}

function ShopError({ params, status, error }: { params: ShopParams; status: number; error: unknown }) {
  if (status === 404 && params.page > 1) {
    return (
      <EmptyState
        title="That page doesn’t exist"
        description="The list may have got shorter since the link was made."
        action={
          <Button asChild variant="outline">
            <Link href={shopHref(params, { page: 1 })}>Go to the first page</Link>
          </Button>
        }
      />
    );
  }
  return (
    <ErrorState
      error={error}
      title="We couldn’t load the products"
      action={
        <Button asChild variant="outline">
          <Link href={shopHref(params)}>Try again</Link>
        </Button>
      }
    />
  );
}

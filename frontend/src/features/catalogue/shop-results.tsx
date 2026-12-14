import Link from "next/link";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState } from "@/components/common/states";
import { CategoryTabs } from "@/components/products/category-tabs";
import { ProductGrid } from "@/components/products/catalogue-product-card";
import { Pagination } from "@/components/common/pagination";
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
  const categoriesPromise = load(fetchCategories);
  // With a category in the address, check it against the (cached) category list
  // first: an unknown slug never reaches the products API, so made-up URLs cannot
  // fill the shared cache or cause backend calls (review SEC-1).
  const categoriesFirst = params.category ? await categoriesPromise : null;
  const knownCategory =
    !categoriesFirst || !categoriesFirst.ok || categoriesFirst.data.some((c) => c.slug === params.category);
  const [categoriesResult, productsResult] = await Promise.all([
    categoriesPromise,
    knownCategory ? load(() => fetchProducts(query)) : Promise.resolve(null),
  ]);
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
      {productsResult === null ? (
        <NoResults params={params} activeCategory={null} unknownCategory categories={categories} />
      ) : productsResult.ok ? (
        <Results params={params} page={productsResult.data} activeCategory={activeCategory} categoriesKnown={categoriesResult.ok} categories={categories} />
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
  categories,
}: {
  params: ShopParams;
  page: ProductPage;
  activeCategory: CategoryModel | null;
  categoriesKnown: boolean;
  categories: readonly CategoryModel[];
}) {
  const products = mapProducts(page.results, serverMapOptions());
  // The total is the server's count, so it stays the same on every page. Only
  // this page's invalid records are known here, so subtracting them made the
  // total change from page to page (Phase 5 review §18, Graphify comment on
  // PR #9; replaces the Phase 4 INT-5 adjustment). Dropped records are rare
  // (CONTRACTS FB-1, database checks); when a page has some, it says so below.
  const shownCount = page.count;
  const droppedOnPage = page.results.length - products.length;
  const totalPages = Math.max(1, Math.ceil(page.count / SHOP_PAGE_SIZE));
  const unknownCategory = params.category !== null && categoriesKnown && activeCategory === null;

  if (page.count === 0) {
    return <NoResults params={params} activeCategory={activeCategory} unknownCategory={unknownCategory} categories={categories} />;
  }


  return (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        {/* Announced after a search or filter change (the page title stays "Shop"). */}
        <p role="status" className="text-sub text-ink">
          {shownCount} {shownCount === 1 ? "product" : "products"}
          {params.q ? ` for “${params.q}”` : null}
          {activeCategory ? (
            <>
              {" in "}
              <span lang="sw">{activeCategory.localName}</span>
            </>
          ) : null}
          {totalPages > 1 ? <span className="text-ink-muted">, page {params.page} of {totalPages}</span> : null}
        </p>
        <SortLinks params={params} />
      </div>
      {products.length > 0 ? (
        <>
          <ProductGrid products={products} label={params.q ? `Search results for ${params.q}` : "Products"} headingLevel={2} prioritiseFirst={2} />
          {droppedOnPage > 0 ? (
            <p className="text-small text-ink-muted">Some products on this page can’t be shown right now.</p>
          ) : null}
        </>
      ) : (
        // Every item on this page had invalid data and was left out (mapper): say so, keep the page links (ARC-5).
        <p className="rounded-card bg-tint p-6 text-sub text-ink-muted">The products on this page can’t be shown right now.</p>
      )}
      <Pagination page={params.page} totalPages={totalPages} hrefFor={(p) => shopHref(params, { page: p })} />
    </>
  );
}

function SortLinks({ params }: { params: ShopParams }) {
  return (
    // One row; scrolls sideways on narrow phones instead of wrapping (UX-3, A11Y-9).
    <nav aria-label="Sort products" className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="shrink-0 text-small font-semibold text-ink-muted">
        Sort by
      </span>
      <ul className="relative -my-1 flex min-w-0 gap-2 overflow-x-auto py-1">
        {ORDERINGS.map((ordering) => {
          const active = ordering === params.ordering;
          return (
            <li key={ordering} className="relative shrink-0">
              <Link
                href={shopHref(params, { ordering })}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "inline-flex h-11 items-center rounded-pill border-2 px-3 text-small font-semibold whitespace-nowrap md:h-8",
                  active ? "border-ink bg-ink text-cream" : "border-line bg-card text-ink hover:border-border-strong",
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

function NoResults({
  params,
  activeCategory,
  unknownCategory,
  categories,
}: {
  params: ShopParams;
  activeCategory: CategoryModel | null;
  unknownCategory: boolean;
  /** The shop's own categories (from the API) offered as the next step; none if unknown (INT-7). */
  categories: readonly CategoryModel[];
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
        title={`No products match “${params.q}”${activeCategory ? ` in ${activeCategory.name}` : ""}`}
        description={
          <>
            <p>Check the spelling, or try the English or Swahili name.</p>
            {categories.length > 0 ? (
              <>
                <p className="mt-3">Or browse a category:</p>
                <ul aria-label="Categories" className="mt-2 flex flex-wrap justify-center gap-2">
                  {categories.map((category) => (
                    <li key={category.slug}>
                      <Link
                        href={shopHref(params, { q: null, category: category.slug })}
                        className="inline-flex min-h-11 items-center gap-1 rounded-pill border-2 border-border-strong bg-card px-4 font-semibold text-ink hover:bg-tint"
                      >
                        <span lang="sw">{category.localName}</span>
                        <span className="font-normal text-ink-muted">({category.name})</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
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
      title={activeCategory ? `Nothing in ${activeCategory.name} right now` : "No products right now"}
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

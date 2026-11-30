import Link from "next/link";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState } from "@/components/common/states";
import { MealKitGrid } from "@/components/meal-kits/meal-kit-card";
import { Button } from "@/components/ui/button";
import { mapMealKits } from "@/features/catalogue/mappers";
import { fetchMealKits } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";
import type { RawSearchParams } from "@/features/catalogue/shop-params";

export const MEAL_KIT_PAGE_SIZE = 12;

function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = raw && /^\d{1,4}$/.test(raw) ? Number(raw) : 1;
  return n >= 1 ? n : 1;
}

function pageHref(page: number): string {
  return page > 1 ? `/meal-kits?page=${page}` : "/meal-kits";
}

/** The meal-kits page's results (server component; own module so tests can render it). */
export async function MealKitResults({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const page = readPage((await searchParams).page);
  const result = await load(() => fetchMealKits({ page_size: MEAL_KIT_PAGE_SIZE, ...(page > 1 ? { page } : {}) }));
  if (!result.ok) {
    if (result.error.status === 404 && page > 1) {
      return (
        <EmptyState
          title="That page doesn’t exist"
          action={
            <Button asChild variant="outline">
              <Link href="/meal-kits">Go to the first page</Link>
            </Button>
          }
        />
      );
    }
    return (
      <ErrorState
        error={result.error}
        title="We couldn’t load the meal kits"
        action={
          <Button asChild variant="outline">
            <Link href={pageHref(page)}>Try again</Link>
          </Button>
        }
      />
    );
  }
  const kits = mapMealKits(result.data.results, serverMapOptions());
  if (kits.length === 0) {
    return (
      <EmptyState
        title="No meal kits today"
        description="Check back tomorrow, or build your own basket in the shop."
        action={
          <Button asChild variant="outline">
            <Link href="/shop">Go to the shop</Link>
          </Button>
        }
      />
    );
  }
  const totalPages = Math.max(1, Math.ceil(result.data.count / MEAL_KIT_PAGE_SIZE));
  return (
    <div className="flex flex-col gap-6">
      <MealKitGrid kits={kits} label="Meal kits" headingLevel={2} />
      {totalPages > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-center gap-4">
          {page > 1 ? (
            <Button asChild variant="outline">
              <Link href={pageHref(page - 1)} rel="prev">
                Previous page
              </Link>
            </Button>
          ) : null}
          <span className="text-small text-ink-muted">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Button asChild variant="outline">
              <Link href={pageHref(page + 1)} rel="next">
                Next page
              </Link>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

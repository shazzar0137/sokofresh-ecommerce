import Link from "next/link";
import { Suspense } from "react";

import { ErrorState } from "@/components/common/error-state";
import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { MealKitGrid } from "@/components/meal-kits/meal-kit-card";
import { HOME_MEAL_KIT_QUERY } from "@/features/catalogue/home-queries";
import { mapMealKits } from "@/features/catalogue/mappers";
import { fetchMealKits } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";

/** "Tonight's plate, one tap" (design p1, FE-10): up to three kits from the API. */
export function HomeMealKits() {
  return (
    <section aria-labelledby="meal-kits-title" className="bg-cream py-12 md:py-16">
      <PageContainer>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="meal-kits-title" className="font-display text-h1 font-extrabold text-ink">
              Tonight’s plate, one tap
            </h2>
            <p className="mt-2 text-sub text-ink-muted">Pick the meal. We pack everything for it, and the kit costs less than buying each item.</p>
          </div>
          <Link href="/meal-kits" className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4 hover:no-underline">
            All meal kits
          </Link>
        </div>
        <Suspense fallback={<LoadingState label="Loading meal kits" rows={3} />}>
          <LoadedMealKits />
        </Suspense>
      </PageContainer>
    </section>
  );
}

/** Exported for tests. */
export async function LoadedMealKits() {
  const result = await load(() => fetchMealKits(HOME_MEAL_KIT_QUERY));
  if (!result.ok) {
    return <ErrorState error={result.error} title="Meal kits are unavailable" headingLevel={3} />;
  }
  const kits = mapMealKits(result.data.results, serverMapOptions());
  if (kits.length === 0) {
    return <p className="rounded-card bg-tint p-6 text-sub text-ink-muted">No meal kits today. Check back tomorrow.</p>;
  }
  return <MealKitGrid kits={kits} label="Meal kits" />;
}

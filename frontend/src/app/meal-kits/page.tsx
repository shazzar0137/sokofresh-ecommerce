import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { MealKitResults } from "@/features/catalogue/meal-kit-results";

export const metadata: Metadata = {
  title: "Meal kits",
  description: "Everything for tonight's meal in one tap, for less than buying each item.",
};

/** All meal kits (FE-10, FE-11), paginated by the API (F-16). */
export default function MealKitsPage({ searchParams }: PageProps<"/meal-kits">) {
  return (
    <PageContainer className="py-10 md:py-14">
      <h1 className="font-display text-h1 font-extrabold text-ink">Meal kits</h1>
      <p className="mt-2 mb-6 text-sub text-ink-muted">
        Pick the meal. We pack everything for it, and the kit costs less than buying each item.
      </p>
      <Suspense fallback={<LoadingState label="Loading meal kits" rows={4} />}>
        <MealKitResults searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { ShopResults } from "@/features/catalogue/shop-results";

export const metadata: Metadata = {
  title: "Shop",
  description: "Fresh vegetables, fruit, flour, milk, eggs, meat, fish and tea from named Kenyan farms, with today's prices in KES.",
};

/**
 * The catalogue (FE-03..FE-06). Everything the visitor chooses (search,
 * category, sort order, page) is in the address, so results can be shared,
 * bookmarked and survive refresh. Data comes from the real API on every
 * request, through the 30-second shared cache (F-9).
 */
export default function ShopPage({ searchParams }: PageProps<"/shop">) {
  return (
    <PageContainer className="py-10 md:py-14">
      <h1 className="font-display text-h1 font-extrabold text-ink">Fresh from the soko</h1>
      <p className="mt-2 mb-6 text-sub text-ink-muted">
        Prices today. Stock is limited because we only buy what the farmers harvested this morning.
      </p>
      <Suspense fallback={<LoadingState label="Loading products" rows={6} />}>
        <ShopResults searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { BasketView } from "@/features/cart/basket-view";
import { mapZones } from "@/features/catalogue/mappers";
import { fetchDeliveryZones } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";

export const metadata: Metadata = { title: "Your basket" };

/**
 * The basket page (F-4, mobile's main basket view; the header opens the same
 * basket as a slide-over). The basket itself is read in the browser through
 * the same-origin rewrite (KI-027): only the public delivery-zone list, for
 * the area picker, is fetched on the server (cached 30 s).
 */
export default function BasketPage() {
  return (
    <div className="py-8 md:py-12">
      <PageContainer>
        <h1 className="mb-6 font-display text-h1 font-extrabold text-ink">Your basket</h1>
        <Suspense fallback={<LoadingState label="Loading your basket" rows={3} />}>
          <BasketWithZones />
        </Suspense>
      </PageContainer>
    </div>
  );
}

async function BasketWithZones() {
  const zones = await load(fetchDeliveryZones);
  const options = serverMapOptions();
  return <BasketView zones={zones.ok ? mapZones(zones.data, options) : []} mediaOrigins={options.allowedImageOrigins} />;
}

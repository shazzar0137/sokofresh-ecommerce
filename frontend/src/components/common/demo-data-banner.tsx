import { Suspense } from "react";

import { HOME_MEAL_KIT_QUERY, HOME_PRODUCT_QUERY } from "@/features/catalogue/home-queries";
import { fetchDeliveryZones, fetchMealKits, fetchProducts } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";

/**
 * Shown when the backend returns demo records (`is_demo: true`, made by the
 * seed command): their prices, stock and fees are samples (CONTRACTS.md F-15).
 * Real records never show it.
 */
export function DemoDataNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div role="note" data-demo-banner="" className="bg-gold px-4 py-2 text-center text-small font-semibold text-gold-foreground">
      Demo data: the products, prices, stock and delivery fees shown are samples, not real SokoFresh information.
    </div>
  );
}

export function DemoDataBanner() {
  return (
    <Suspense fallback={null}>
      <LoadedDemoDataBanner />
    </Suspense>
  );
}

/** Exported for tests. */
export async function LoadedDemoDataBanner() {
  const [products, kits, zones] = await Promise.all([
    load(() => fetchProducts(HOME_PRODUCT_QUERY)),
    load(() => fetchMealKits(HOME_MEAL_KIT_QUERY)),
    load(fetchDeliveryZones),
  ]);
  const show =
    (products.ok && products.data.results.some((p) => p.is_demo)) ||
    (kits.ok && kits.data.results.some((k) => k.is_demo)) ||
    (zones.ok && zones.data.some((z) => z.is_demo));
  return <DemoDataNotice show={show} />;
}

import { Suspense } from "react";

import { Hero } from "@/components/home/hero";
import { HomeMealKits } from "@/components/home/home-meal-kits";
import { HomeProducts } from "@/components/home/home-products";
import { TrustStrip } from "@/components/home/trust-strip";
import { WhyUs } from "@/components/home/why-us";
import { mapStoreSettings } from "@/features/catalogue/mappers";
import { fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";

/**
 * Home page (FE-02), sections in the design's order: hero with delivery area
 * and estimate, trust strip, meal kits, categories and products, reasons,
 * testimonial. Every catalogue section streams in on its own, so a slow or
 * failing API call affects only that section.
 */
export default function HomePage() {
  return (
    <>
      <Hero />
      {/* Placeholders never promise pay on delivery before the settings arrive (review API-10); this may shift the strip slightly when it is on (trade-off over ARC-9). */}
      <Suspense fallback={<TrustStrip payOnDelivery={false} />}>
        <SettingsDependent part="trust" />
      </Suspense>
      <HomeMealKits />
      <HomeProducts />
      <Suspense fallback={<WhyUs payOnDelivery={false} />}>
        <SettingsDependent part="why" />
      </Suspense>
    </>
  );
}

async function SettingsDependent({ part }: { part: "trust" | "why" }) {
  const settings = await load(fetchStoreSettings);
  const payOnDelivery = settings.ok ? mapStoreSettings(settings.data).allowPayOnDelivery : false;
  return part === "trust" ? <TrustStrip payOnDelivery={payOnDelivery} /> : <WhyUs payOnDelivery={payOnDelivery} />;
}

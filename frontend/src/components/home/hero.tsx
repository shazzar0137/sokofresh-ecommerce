import Link from "next/link";
import { Suspense, type ComponentProps, type ReactNode } from "react";

import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { mapStoreSettings, mapZone } from "@/features/catalogue/mappers";
import { fetchDeliveryZones, fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";
import { DeliveryAreaPicker, DeliveryEstimate } from "@/features/delivery/delivery-area-picker";

import { HeroIllustration } from "./hero-illustration";

/** The design's hero copy; staff can replace it in store settings (hero_heading / hero_subheading). */
export const DEFAULT_HERO_HEADING = "Picked at dawn. At your gate by evening.";
export const DEFAULT_HERO_SUBHEADING =
  "Vegetables from Kinangop, mangoes from Kitui, tilapia from Lake Victoria. Order from the farmers you already trust, without the trip to the market.";

/** Hero (FE-02): heading, delivery area with its estimate (A-12), and "Start shopping". */
export function HeroView({
  heading = DEFAULT_HERO_HEADING,
  subheading = DEFAULT_HERO_SUBHEADING,
  delivery,
}: {
  heading?: string;
  subheading?: string;
  delivery: ReactNode;
}) {
  return (
    <section aria-labelledby="hero-title" className="bg-cream py-10 md:py-16 lg:py-20">
      <PageContainer className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="max-w-[47rem]">
          <h1 id="hero-title" className="font-display text-display font-extrabold text-ink">
            {heading}
          </h1>
          <p className="mt-5 text-lead text-ink-muted">{subheading}</p>
          <div className="mt-6">{delivery}</div>
          <Button asChild size="lg" className="mt-6 w-full sm:w-auto">
            <Link href="/shop">Start shopping</Link>
          </Button>
        </div>
        <HeroIllustration className="relative mx-auto hidden w-full max-w-[26rem] lg:block" />
      </PageContainer>
    </section>
  );
}

export function HeroDelivery({ zones }: { zones: ComponentProps<typeof DeliveryAreaPicker>["zones"] | null }) {
  return (
    <div role="group" aria-labelledby="hero-delivery-label">
      <p id="hero-delivery-label" className="mb-2 text-small font-semibold text-ink-muted">
        Where should we deliver?
      </p>
      {zones && zones.length > 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <DeliveryAreaPicker zones={zones} variant="hero" />
          <DeliveryEstimate zones={zones} className="sm:flex-1" />
        </div>
      ) : (
        <p className="rounded-control bg-tint px-4 py-3 text-small text-ink">
          {zones ? "Delivery areas are being set up." : "We couldn't load delivery areas just now. You can still browse the shop."}
        </p>
      )}
    </div>
  );
}

function HeroDeliveryPlaceholder() {
  return (
    <div role="status" className="h-[4.5rem] rounded-control bg-tint">
      <span className="sr-only">Loading delivery areas…</span>
    </div>
  );
}

export function Hero() {
  return (
    <Suspense fallback={<HeroView delivery={<HeroDeliveryPlaceholder />} />}>
      <LoadedHero />
    </Suspense>
  );
}

/** Exported for tests. */
export async function LoadedHero() {
  const [settings, zones] = await Promise.all([load(fetchStoreSettings), load(fetchDeliveryZones)]);
  const info = settings.ok ? mapStoreSettings(settings.data) : null;
  return (
    <HeroView
      heading={info?.heroHeading ?? undefined}
      subheading={info?.heroSubheading ?? undefined}
      delivery={<HeroDelivery zones={zones.ok ? zones.data.map(mapZone) : null} />}
    />
  );
}

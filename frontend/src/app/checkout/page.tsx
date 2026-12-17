import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { CheckoutFlow } from "@/components/checkout/checkout-flow";
import { mapStoreSettings, mapZones } from "@/features/catalogue/mappers";
import { fetchDeliveryZones, fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";
import type { PaymentTiming } from "@/features/checkout/checkout-api";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

/**
 * Checkout (plan §8, contract v0.4.0). This page alone may load Google Maps
 * (next.config.ts headers); links here are full page loads. The public zone
 * list and store settings come from the server (cached 30 s); everything about
 * the customer (addresses, quote, the order) is read in the browser.
 */
export default function CheckoutPage() {
  return (
    <div className="py-8 wrap-anywhere md:py-12">
      <PageContainer className="max-w-3xl">
        <h1 className="mb-6 font-display text-h1 font-extrabold text-ink">Checkout</h1>
        <Suspense fallback={<LoadingState label="Loading checkout" rows={3} />}>
          <CheckoutWithSettings />
        </Suspense>
      </PageContainer>
    </div>
  );
}

async function CheckoutWithSettings() {
  const [zones, settings] = await Promise.all([load(fetchDeliveryZones), load(fetchStoreSettings)]);
  const store = settings.ok ? mapStoreSettings(settings.data) : null;
  // Unknown settings (the request failed): offer both and let the server decide at placement
  // (409 payment_timing_unavailable removes an option that is switched off).
  const options: PaymentTiming[] = store
    ? [...(store.allowPayNow ? (["pay_now"] as const) : []), ...(store.allowPayOnDelivery ? (["pay_on_delivery"] as const) : [])]
    : ["pay_now", "pay_on_delivery"];
  return <CheckoutFlow zones={zones.ok ? mapZones(zones.data) : []} paymentOptions={options} holdMinutes={store?.paymentHoldMinutes ?? 30} />;
}

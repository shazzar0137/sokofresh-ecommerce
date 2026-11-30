import { Suspense } from "react";

import { mapStoreSettings, mapZone } from "@/features/catalogue/mappers";
import { fetchDeliveryZones, fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";
import { announcementsFor } from "@/features/catalogue/store-messages";
import { DeliveryAreaPicker } from "@/features/delivery/delivery-area-picker";

import { SiteHeader } from "./site-header";

/** The header with store settings and delivery zones from the API (streamed in). */
export function SiteHeaderWithData() {
  return (
    <Suspense fallback={<SiteHeader loading />}>
      <LoadedHeader />
    </Suspense>
  );
}

/** Exported for tests. */
export async function LoadedHeader() {
  const [settings, zones] = await Promise.all([load(fetchStoreSettings), load(fetchDeliveryZones)]);
  const info = settings.ok ? mapStoreSettings(settings.data) : null;
  return (
    <SiteHeader
      announcements={info ? announcementsFor(info) : undefined}
      notice={info?.announcement}
      deliveryArea={
        zones.ok && zones.data.length > 0 ? (
          <DeliveryAreaPicker zones={zones.data.map(mapZone)} />
        ) : (
          <p className="px-2 text-small text-ink-muted">Delivery areas are unavailable right now.</p>
        )
      }
    />
  );
}

import { Suspense } from "react";

import { DemoDataNotice, hasDemoZones } from "@/components/common/demo-data-banner";
import { mapStoreSettings, mapZones } from "@/features/catalogue/mappers";
import { fetchDeliveryZones, fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load, serverMapOptions } from "@/features/catalogue/server/load";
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
  const options = serverMapOptions();
  const zoneModels = zones.ok ? mapZones(zones.data, options) : null;
  // Everything above <main> arrives in one piece, so the page moves at most once (PERF-2).
  return (
    <SiteHeader
      demoNotice={<DemoDataNotice show={hasDemoZones(zoneModels)} />}
      announcements={info ? announcementsFor(info, zoneModels) : undefined}
      notice={info?.announcement}
      basket={{ zones: zoneModels ?? [], mediaOrigins: options.allowedImageOrigins }}
      deliveryArea={
        zoneModels && zoneModels.length > 0 ? (
          <DeliveryAreaPicker zones={zoneModels} />
        ) : (
          <p className="px-2 text-small text-ink-muted">Delivery areas are unavailable right now.</p>
        )
      }
    />
  );
}

import { Suspense } from "react";

import { mapStoreSettings } from "@/features/catalogue/mappers";
import { fetchStoreSettings } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";

import { SiteFooter } from "./site-footer";

export function SiteFooterWithData() {
  return (
    <Suspense fallback={<SiteFooter />}>
      <LoadedFooter />
    </Suspense>
  );
}

/** Exported for tests. */
export async function LoadedFooter() {
  const settings = await load(fetchStoreSettings);
  return <SiteFooter info={settings.ok ? mapStoreSettings(settings.data) : null} />;
}

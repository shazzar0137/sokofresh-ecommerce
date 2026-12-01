import type { ZoneModel } from "@/features/catalogue/mappers";

/**
 * Shown when the backend returns demo records (`is_demo: true`, made by the
 * seed command): their prices, stock and fees are samples (CONTRACTS.md F-15).
 *
 * Decided from the delivery zones the header already loads, so no page makes
 * extra catalogue calls for it (reviews ARC-3, PERF-4). Because staff can
 * replace the demo zones while demo products remain, each demo product and
 * kit card also says "Sample price" itself (integration review ARC-3 / API-1).
 * A store-level demo flag from the backend would be more exact (FB-2). Kept to one line on phones so it
 * moves the page as little as possible when it streams in (PERF-2).
 */
export function DemoDataNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p role="note" data-demo-banner="" className="bg-gold px-4 py-2 text-center text-small font-semibold text-gold-foreground">
      Demo data: prices, stock and fees are samples.
    </p>
  );
}

export function hasDemoZones(zones: readonly ZoneModel[] | null): boolean {
  return zones?.some((z) => z.isDemo) ?? false;
}

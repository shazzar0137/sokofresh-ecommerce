import { Suspense, type ReactNode } from "react";

import { BasketButton } from "@/components/navigation/basket-button";
import { Logo } from "@/components/navigation/logo";
import { SearchBox } from "@/components/navigation/search-box";
import { SearchBoxFallback } from "@/components/navigation/search-box-fallback";

import { AnnouncementBar } from "./announcement-bar";
import { PageContainer } from "./page-container";

export interface SiteHeaderProps {
  /** Top-bar messages from store settings (free delivery, payment options). */
  announcements?: readonly string[];
  /** Staff announcement from store settings, shown under the top bar. */
  notice?: string | null;
  /** The delivery-area picker (or a placeholder while zones load). */
  deliveryArea?: ReactNode;
  /** Basket count: from the basket API in Phase 5; no number until then. */
  basketCount?: number;
  /** Demo-data notice (F-15), shown under the store's own top bar (review UX-2). */
  demoNotice?: ReactNode;
  /** Shown while settings and zones stream in: same size as the loaded header (no layout shift). */
  loading?: boolean;
}

/**
 * Desktop (1024+): logo · area · search · basket on one row (design p1, plus
 * the area picker from FE-01). Tablet (768+): logo · search · basket, area
 * underneath. Phone: logo and basket, then the area, then full-width search
 * (design p2).
 *
 * Source order follows the phone layout (logo, basket, area, search) so Tab
 * follows what people see on the most common screen (review A11Y-4).
 */
export function SiteHeader({ announcements, notice, demoNotice, deliveryArea, basketCount, loading = false }: SiteHeaderProps) {
  const area = loading ? <span aria-hidden="true" className="block h-11" /> : deliveryArea;
  return (
    <header className="border-b border-line bg-cream">
      <AnnouncementBar messages={announcements} reserveSpace={loading} />
      {demoNotice}
      {notice ? (
        <p role="note" className="bg-tint px-5 py-2 text-center text-small font-semibold text-ink">
          {notice}
        </p>
      ) : null}
      <PageContainer className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 py-4 md:grid-cols-[auto_minmax(0,1fr)_auto] md:gap-x-6 md:py-5 lg:grid-cols-[auto_auto_minmax(0,1fr)_auto]">
        <Logo className="justify-self-start" />
        <div className="col-start-2 row-start-1 justify-self-end md:col-start-3 lg:col-start-4">
          <BasketButton count={basketCount} />
        </div>
        {area ? (
          <div className="col-span-2 row-start-2 -ml-2 md:col-span-3 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:ml-0">{area}</div>
        ) : null}
        <div className="col-span-2 row-start-3 md:col-span-1 md:col-start-2 md:row-start-1 lg:col-start-3">
          <Suspense fallback={<SearchBoxFallback />}>
            <SearchBox />
          </Suspense>
        </div>
      </PageContainer>
    </header>
  );
}

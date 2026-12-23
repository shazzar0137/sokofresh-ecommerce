import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { BasketButton } from "@/components/navigation/basket-button";
import { Logo } from "@/components/navigation/logo";
import { SearchBox } from "@/components/navigation/search-box";
import { SearchBoxFallback } from "@/components/navigation/search-box-fallback";
import { AccountButton } from "@/features/authentication/account-button";
import { LiveBasketButton } from "@/features/cart/live-basket-button";
import type { ZoneModel } from "@/features/catalogue/mappers";

import { AnnouncementBar } from "./announcement-bar";
import { PageContainer } from "./page-container";

export interface SiteHeaderProps {
  /** Top-bar messages from store settings (free delivery, payment options). */
  announcements?: readonly string[];
  /** Staff announcement from store settings, shown under the top bar. */
  notice?: string | null;
  /** The delivery-area picker (or a placeholder while zones load). */
  deliveryArea?: ReactNode;
  /**
   * A fixed basket count (previews and tests). The live header leaves it out and
   * passes `basket` instead: the count then comes from the server basket (F-5).
   */
  basketCount?: number;
  /** Live basket (Phase 5): delivery zones and allowed image origins for the slide-over basket. */
  basket?: { zones: readonly ZoneModel[]; mediaOrigins: readonly string[] };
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
 * Every width is a wrapping row (flex-wrap), never fixed grid columns: with
 * enlarged text the search box, whose minimum width is in rem and so grows
 * with the text, moves to the next line instead of covering Account and
 * Basket (WCAG 1.4.4 / 1.4.10; integration review R-6).
 *
 * Source order follows the phone layout (logo, basket, area, search) so Tab
 * follows what people see on the most common screen (review A11Y-4).
 */
export function SiteHeader({ announcements, notice, demoNotice, deliveryArea, basketCount, basket, loading = false }: SiteHeaderProps) {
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
      {/* One wrapping row at every width; `order` places the parts for tablet and
          desktop while the source order stays the phone's (logo, buttons, area, search). */}
      <PageContainer className="relative flex flex-wrap items-center gap-x-4 gap-y-3 py-4 md:gap-x-6 md:py-5">
        <Logo />
        <div className="ml-auto flex items-center gap-1 md:order-4 lg:order-5">
          <AccountButton />
          {basket && basketCount === undefined ? (
            <LiveBasketButton zones={basket.zones} mediaOrigins={basket.mediaOrigins} />
          ) : (
            <BasketButton count={basketCount} />
          )}
        </div>
        {area ? (
          <div className="-ml-2 w-full md:order-5 lg:order-2 lg:ml-0 lg:w-auto">{area}</div>
        ) : null}
        <div className="w-full md:order-2 md:w-auto md:min-w-0 md:flex-[1_1_16rem] lg:order-3">
          <Suspense fallback={<SearchBoxFallback />}>
            <SearchBox />
          </Suspense>
        </div>
        {/* UX-7: the two catalogue pages, on every width (last on phones, before Account from tablet up). */}
        <nav aria-label="Main" className="-ml-3 w-full md:order-3 md:ml-0 md:w-auto lg:order-4">
          <ul className="flex flex-wrap items-center gap-1">
            <li>
              <Link href="/shop" prefetch={false} className="inline-flex min-h-11 items-center rounded-pill px-3 font-semibold text-ink hover:bg-tint">
                Shop
              </Link>
            </li>
            <li>
              <Link href="/meal-kits" prefetch={false} className="inline-flex min-h-11 items-center rounded-pill px-3 font-semibold text-ink hover:bg-tint">
                Meal kits
              </Link>
            </li>
          </ul>
        </nav>
      </PageContainer>
    </header>
  );
}

import Link from "next/link";
import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { StockModel } from "@/features/catalogue/mappers";

import { PriceDisplay } from "./price-display";
import { TILE_TONES, type TileTone } from "@/features/catalogue/tile-tones";
import { DiscountBadge, OriginLine, StockNote } from "./product-labels";

/**
 * Product card layout from the design (FE-04): pastel photo tile with an
 * optional discount badge, then name, local name and origin, stock note,
 * price and an action slot.
 *
 * This is a presentation primitive: it receives plain values (from the
 * catalogue mapper) and an `action` element (the Add control).
 */

export { TILE_TONES, type TileTone } from "@/features/catalogue/tile-tones";

export interface ProductCardProps {
  name: string;
  /** Language of `name` when it is not English, e.g. "sw" for "Sukuma wiki" (NFR-09). */
  nameLang?: "sw" | "en";
  localName?: string;
  localNameLang?: "sw" | "en";
  origin?: string;
  /** Unit sold, e.g. "1kg" or "bunch". Shown only when the name doesn't already say it. */
  unit?: string;
  price: number;
  wasPrice?: number | null;
  discountPercent?: number | null;
  /** Stock as the backend reports it (CONTRACTS.md F-10). */
  stock: StockModel;
  tone?: TileTone;
  /** Product image (next/image) or decorative placeholder. */
  media: ReactNode;
  /** Usually the add-to-basket control. */
  action?: ReactNode;
  /** The backend marks seed records `is_demo` (CONTRACTS.md F-15): their price and stock are samples. */
  isDemo?: boolean;
  headingLevel?: 2 | 3;
  className?: string;
  /** The product's page (D-084): the name becomes a link to it. */
  href?: string;
}

export function ProductCard({
  name,
  nameLang,
  localName,
  localNameLang,
  origin,
  unit,
  price,
  wasPrice,
  discountPercent,
  stock,
  tone = "rice",
  media,
  action,
  headingLevel = 3,
  className,
  isDemo = false,
  href,
}: ProductCardProps) {
  const H = headingLevel === 2 ? "h2" : "h3";
  const headingId = useId();
  return (
    // Named by its heading, so a screen-reader list of articles reads product names.
    // The Add control carries the product name in its accessible name
    // ("Add Tomatoes 1kg to basket"), not just "Add" (review A11Y-3).
    <article
      aria-labelledby={headingId}
      className={cn(
        "flex h-full flex-col overflow-hidden rounded-card border border-line bg-card shadow-card",
        className,
      )}
    >
      <div className={cn("relative flex aspect-[242/130] items-center justify-center", TILE_TONES[tone])}>
        {discountPercent ? <DiscountBadge percent={discountPercent} className="absolute top-2 left-2" /> : null}
        {media}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3 md:p-4">
        <H id={headingId} lang={nameLang} className="font-display text-product font-extrabold wrap-anywhere text-ink">
          {/* No viewport prefetch on card links: scrolling a long list would fetch every product page on mobile data. */}
          {href ? (
            <Link href={href} prefetch={false} className="underline-offset-4 hover:underline focus-visible:underline">
              {name}
            </Link>
          ) : (
            name
          )}
        </H>
        <OriginLine localName={localName} localNameLang={localNameLang} origin={origin} />
        {unit && !name.toLocaleLowerCase().includes(unit.toLocaleLowerCase()) ? (
          <p className="text-caption text-ink-muted">Per {unit}</p>
        ) : null}
        <StockNote stock={stock} />
        {/* On the card itself, so sample prices are never shown as real, whatever the header's
            notice decides from the delivery zones (integration review ARC-3 / API-1). */}
        {isDemo ? <p className="text-caption font-semibold text-ink-muted">Sample price (demo data)</p> : null}
        {/* Phones: price, then a full-width button, the same on every card (review UX-4; a long price
            can never push the button out, Phase 3 UX-7). From 640 px: side by side as in the design. */}
        <div className="mt-auto flex flex-col items-stretch gap-2 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <PriceDisplay price={price} wasPrice={wasPrice} className="min-w-0" />
          {action}
        </div>
      </div>
    </article>
  );
}

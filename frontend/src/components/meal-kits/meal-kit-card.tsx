import Image from "next/image";
import { useId } from "react";

import { AddToBasketButton } from "@/components/products/add-to-basket-button";
import { PriceDisplay } from "@/components/products/price-display";
import type { MealKitModel } from "@/features/catalogue/mappers";
import { cn } from "@/lib/utils";
import { formatKES } from "@/utils/money";

/**
 * The design's three kit colours, in order: green, black, red. Each panel
 * keeps the design's white text and the light "Add whole kit" button; the
 * surface-* class switches the focus ring to cream (contrast on dark panels).
 */
const KIT_SURFACES = [
  "surface-brand bg-brand text-brand-foreground",
  "surface-dark bg-ink text-cream",
  "surface-accent bg-accent text-accent-foreground",
] as const;

/**
 * Meal-kit card (FE-10, FE-11): name, what's in it, the kit price and, only
 * when the backend reports a saving, the separate-items total struck through
 * (F-11: never calculated here). A kit with a sold-out item cannot be added
 * and says which item is missing (F-19).
 */
export function MealKitCard({
  kit,
  index = 0,
  headingLevel = 3,
}: {
  kit: MealKitModel;
  index?: number;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? "h2" : "h3";
  const headingId = useId();
  const soldOut = kit.items.filter((i) => !i.isAvailable);
  return (
    <article
      aria-labelledby={headingId}
      className={cn("flex h-full flex-col gap-4 rounded-panel p-6 md:p-7", KIT_SURFACES[index % KIT_SURFACES.length])}
    >
      <H id={headingId} className="font-display text-h2 font-extrabold wrap-anywhere">
        {kit.name}
        {/* The kit's Swahili name, when the shop gives one (integration review A11Y-4/API-9). */}
        {kit.localName && kit.localName.toLocaleLowerCase() !== kit.name.toLocaleLowerCase() ? (
          <>
            <span className="sr-only">, </span>
            <span lang="sw" className="mt-1 block font-body text-sub font-semibold opacity-85">
              {kit.localName}
            </span>
          </>
        ) : null}
      </H>
      {kit.image ? (
        <div className="relative aspect-[3/1] overflow-hidden rounded-card bg-card/10">
          <Image src={kit.image.url} alt={kit.image.alt} fill sizes="(min-width: 1024px) 30vw, (min-width: 768px) 45vw, 90vw" className="object-cover" />
        </div>
      ) : null}
      <ul aria-label={`In the ${kit.name} kit`} className="flex list-disc flex-col gap-1 pl-5 text-small">
        {kit.items.map((item) => (
          <li key={item.slug}>
            {item.quantity > 1 ? `${item.quantity} × ` : null}
            {item.name}
            {item.isAvailable ? null : <strong className="font-bold"> (sold out)</strong>}
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-col gap-3">
        <PriceDisplay price={kit.price} wasPrice={kit.separateTotal} wasStyle="full" size="lg" onDark />
        {kit.isDemo ? <p className="text-small font-semibold">Sample prices (demo data)</p> : null}
        {kit.saving && kit.separateTotal ? (
          <p className="text-small font-semibold">
            Save {formatKES(kit.saving)} on buying the items separately ({formatKES(kit.separateTotal)}).
          </p>
        ) : null}
        {kit.isAvailable ? null : (
          <p className="text-small font-semibold">
            {soldOut.length > 0
              ? `Not available right now: ${soldOut.map((i) => i.name).join(", ")} ${soldOut.length === 1 ? "is" : "are"} sold out.`
              : "Not available right now."}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <AddToBasketButton
            slug={kit.slug}
            kind="meal-kit"
            itemName={`the ${kit.name} kit`}
            label="Add whole kit"
            accessibleName={`Add whole kit to basket: ${kit.name}`}
            variant="light"
            soldOut={!kit.isAvailable}
            className="md:h-11"
          />
        </div>
      </div>
    </article>
  );
}

export function MealKitGrid({ kits, label, headingLevel = 3 }: { kits: readonly MealKitModel[]; label: string; headingLevel?: 2 | 3 }) {
  return (
    <ul
      aria-label={label}
      // At most 3 columns (the design), each at least 18rem, so enlarged text
      // gets fewer, wider kits instead of a button sticking out (integration
      // review A11Y-1). Default text: 2 columns at 768 px, 3 from 1024 px.
      className="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fill,minmax(max(min(100%,18rem),calc((100%-2rem)/3)),1fr))]"
    >
      {kits.map((kit, index) => (
        <li key={kit.slug}>
          <MealKitCard kit={kit} index={index} headingLevel={headingLevel} />
        </li>
      ))}
    </ul>
  );
}

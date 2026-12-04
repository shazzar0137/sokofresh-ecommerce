import Link from "next/link";

import type { CategoryModel } from "@/features/catalogue/mappers";
import { cn } from "@/lib/utils";

/**
 * Category filter (FE-03): plain links, so it works without JavaScript and
 * the chosen category is in the address (shareable, survives refresh).
 * Labels are the Swahili names used in the design ("Mboga", "Matunda"), with
 * the English name for screen readers and as a tooltip.
 */
export function CategoryTabs({
  categories,
  activeSlug,
  hrefFor,
  label = "Product categories",
}: {
  categories: readonly CategoryModel[];
  activeSlug: string | null;
  hrefFor: (slug: string | null) => string;
  label?: string;
}) {
  const items: { slug: string | null; text: string; english: string }[] = [
    { slug: null, text: "All", english: "All products" },
    ...categories.map((c) => ({ slug: c.slug, text: c.localName, english: c.name })),
  ];
  return (
    <nav aria-label={label}>
      {/* Scrolls sideways on narrow phones instead of wrapping into many rows. */}
      <ul className="relative -mx-1 flex gap-2 overflow-x-auto px-1 py-1 sm:flex-wrap sm:overflow-visible">
        {items.map((item) => {
          const active = item.slug === activeSlug;
          return (
            <li key={item.slug ?? "all"} className="relative shrink-0">
              <Link
                href={hrefFor(item.slug)}
                aria-current={active ? "page" : undefined}
                title={item.english}
                className={cn(
                  "inline-flex h-11 items-center rounded-pill border-2 border-border-strong px-4 text-[0.9375rem] font-semibold md:h-9",
                  active ? "bg-ink text-cream" : "bg-card text-ink hover:bg-tint",
                )}
              >
                <span lang={item.slug ? "sw" : undefined}>{item.text}</span>
                {item.slug && item.english !== item.text ? (
                  <>
                    {/* The space sits outside the hidden span so it is part of the accessible name. */}{" "}
                    <span className="sr-only">({item.english})</span>
                  </>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

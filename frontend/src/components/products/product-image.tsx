import { Apple, Coffee, Leaf, ShoppingBasket, Wheat, type LucideIcon } from "lucide-react";
import Image from "next/image";

import type { ImageModel } from "@/features/catalogue/mappers";
import { cn } from "@/lib/utils";

/** Fallback drawings per category when a product has no photo (decorative). */
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  mboga: Leaf,
  matunda: Apple,
  unga: Wheat,
  // Mixed categories (milk and eggs; meat and fish) get the neutral basket, so a
  // chicken never shows a fish (review UX-5).
  vinywaji: Coffee,
};

/**
 * Product photo inside the card's coloured tile, through Next.js image
 * optimisation (smaller files, modern formats, lazy loading). Only images from
 * the allowed origins reach this component (catalogue mapper, F-14).
 *
 * With no photo, the tile shows a simple category drawing, hidden from screen
 * readers: the product name is already in the card heading.
 */
export function ProductImage({
  image,
  categorySlug,
  sizes = "(min-width: 1280px) 240px, (min-width: 1024px) 22vw, (min-width: 768px) 30vw, 50vw",
  priority = false,
  className,
}: {
  image: ImageModel | null;
  categorySlug?: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
}) {
  if (image) {
    return (
      <Image
        src={image.url}
        // The API's alt text, or empty (decorative) when staff left it blank: the name is in the heading.
        alt={image.alt}
        fill
        sizes={sizes}
        preload={priority}
        // Streamed after the shell, so the <head> preload may come too late (Next 16 docs): ask for it early too.
        fetchPriority={priority ? "high" : undefined}
        loading={priority ? "eager" : undefined}
        className={cn("object-cover", className)}
      />
    );
  }
  const Icon = (categorySlug && CATEGORY_ICONS[categorySlug]) || ShoppingBasket;
  return <Icon aria-hidden="true" strokeWidth={1.5} className={cn("size-14 text-ink/45 md:size-16", className)} />;
}

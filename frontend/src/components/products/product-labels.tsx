import { Badge } from "@/components/ui/badge";
import type { StockModel } from "@/features/catalogue/mappers";
import { cn } from "@/lib/utils";

/** "Save 40%": the percentage comes from the API (FR-03), never computed here. */
export function DiscountBadge({ percent, className }: { percent: number; className?: string }) {
  if (!Number.isFinite(percent) || percent <= 0) return null;
  return (
    <Badge variant="discount" className={className}>
      Save {Math.round(percent)}%
    </Badge>
  );
}

/**
 * Stock note (FR-04, CONTRACTS.md F-10). Driven by the backend's status, never
 * by a number alone: "Only 9 left" when low (or "Only a few left" when the
 * backend gives no number) and "Sold out" when out of stock. Prices and stock
 * change during the day, so the wording does not say "today" (amendment A-7).
 * Colour is not the only signal: the words carry the meaning.
 */
export function StockNote({ stock, className }: { stock: StockModel; className?: string }) {
  if (stock.status === "out_of_stock") {
    return <p className={cn("text-caption font-bold text-ink-muted", className)}>Sold out</p>;
  }
  if (stock.status !== "low") return null;
  return (
    <p className={cn("text-caption font-bold text-stock-low", className)}>
      {stock.quantityLeft ? `Only ${stock.quantityLeft} left` : "Only a few left"}
    </p>
  );
}

/**
 * Second line on a product card: local name and origin, e.g.
 * "Nyanya · from Kirinyaga". `localNameLang` marks Swahili words so screen
 * readers pronounce them correctly (NFR-09).
 */
export function OriginLine({
  localName,
  localNameLang = "sw",
  origin,
  className,
}: {
  localName?: string;
  localNameLang?: "sw" | "en";
  origin?: string;
  className?: string;
}) {
  if (!localName && !origin) return null;
  return (
    <p className={cn("text-small text-ink-muted", className)}>
      {localName ? <span lang={localNameLang}>{localName}</span> : null}
      {localName && origin ? <span aria-hidden="true"> · </span> : null}
      {localName && origin ? <span className="sr-only">, </span> : null}
      {origin ? <span>from {origin}</span> : null}
    </p>
  );
}

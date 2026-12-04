import Link from "next/link";

import { Button } from "@/components/ui/button";

/**
 * Previous / next page links with "Page 2 of 5" (shop and meal kits). Plain
 * links: the page number is in the address (F-16).
 */
export function Pagination({ page, totalPages, hrefFor }: { page: number; totalPages: number; hrefFor: (page: number) => string }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-4">
      {page > 1 ? (
        <Button asChild variant="outline">
          <Link href={hrefFor(Math.min(page - 1, totalPages))} rel="prev">
            Previous page
          </Link>
        </Button>
      ) : null}
      <span className="text-small text-ink-muted">
        Page {page} of {totalPages}
      </span>
      {page < totalPages ? (
        <Button asChild variant="outline">
          <Link href={hrefFor(page + 1)} rel="next">
            Next page
          </Link>
        </Button>
      ) : null}
    </nav>
  );
}

/** Reads `?page=`: a whole number from 1 to 9999, else 1 (F-16). */
export function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = raw && /^\d{1,4}$/.test(raw) ? Number(raw) : 1;
  return n >= 1 ? n : 1;
}

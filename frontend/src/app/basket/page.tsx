import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Your basket" };

/**
 * Basket placeholder. The server-side basket (D-015) is built in Phase 5;
 * until then this page says plainly that ordering is not open (review UX-1).
 */
export default function BasketPage() {
  return (
    <PageContainer className="py-12 md:py-16">
      <h1 className="mb-6 font-display text-h1 font-extrabold text-ink">Your basket</h1>
      <EmptyState
        title="Online ordering opens soon"
        description="The basket isn’t available yet, so nothing can be added. You can already browse today’s products, prices and meal kits."
        action={
          <Button asChild>
            <Link href="/shop">Browse the shop</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}

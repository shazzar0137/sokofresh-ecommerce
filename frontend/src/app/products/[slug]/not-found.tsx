import Link from "next/link";

import { EmptyState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";

/** An unknown or hidden product (the API's 404). */
export default function ProductNotFound() {
  return (
    <PageContainer className="py-8 md:py-12">
      <h1 className="mb-6 font-display text-h1 font-extrabold text-ink">Product not found</h1>
      <EmptyState
        title="We couldn’t find that product"
        description="It may no longer be sold, or the link may be wrong."
        action={
          <Button asChild>
            <Link href="/shop">Go to the shop</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}

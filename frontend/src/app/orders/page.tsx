import type { Metadata } from "next";

import { PageContainer } from "@/components/layout/page-container";
import { OrderList } from "@/components/orders/order-list";
import { SignInGate } from "@/components/orders/sign-in-gate";

export const metadata: Metadata = { title: "Your orders", robots: { index: false, follow: false } };

export default function OrdersPage() {
  return (
    <div className="py-8 wrap-anywhere md:py-12">
      <PageContainer className="max-w-3xl">
        <h1 className="mb-6 font-display text-h1 font-extrabold text-ink">Your orders</h1>
        <SignInGate path="/orders" what="your orders">
          <OrderList />
        </SignInGate>
      </PageContainer>
    </div>
  );
}

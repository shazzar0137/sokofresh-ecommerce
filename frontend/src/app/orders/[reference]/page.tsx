import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { OrderDetail } from "@/components/orders/order-detail";
import { SignInGate } from "@/components/orders/sign-in-gate";

export const metadata: Metadata = { title: "Your order", robots: { index: false, follow: false } };

/** Loose shape check only; the server decides whether the order exists and is this customer's (A-7). */
const REFERENCE = /^[A-Za-z0-9-]{1,20}$/;

/** Order confirmation (?placed=1), detail and tracking. Read in the browser for the signed-in customer. */
export default function OrderPage({ params, searchParams }: PageProps<"/orders/[reference]">) {
  return (
    <div className="py-8 wrap-anywhere md:py-12">
      <PageContainer className="max-w-3xl">
        <Suspense fallback={<LoadingState label="Loading your order" rows={3} />}>
          <Order params={params} searchParams={searchParams} />
        </Suspense>
      </PageContainer>
    </div>
  );
}

async function Order({ params, searchParams }: Pick<PageProps<"/orders/[reference]">, "params" | "searchParams">) {
  const { reference } = await params;
  let decoded: string;
  try {
    decoded = decodeURIComponent(reference);
  } catch {
    notFound(); // a malformed escape such as "%" is simply not an order
  }
  if (!REFERENCE.test(decoded)) notFound();
  const placed = (await searchParams).placed === "1";
  return (
    <SignInGate path={`/orders/${encodeURIComponent(decoded)}`} what="your order" headingLevel={1}>
      <OrderDetail reference={decoded} justPlaced={placed} />
    </SignInGate>
  );
}

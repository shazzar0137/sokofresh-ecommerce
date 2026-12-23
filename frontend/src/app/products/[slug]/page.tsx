import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { ProductDetailView } from "@/features/catalogue/product-detail";
import { fetchProduct } from "@/features/catalogue/server/catalogue-api";
import { load } from "@/features/catalogue/server/load";

/** The API's slug pattern; anything else is not a product, so Django is not asked. */
const SLUG = /^[-a-zA-Z0-9_]+$/;

/**
 * Metadata reads the same 30-second cached answer as the page. An unknown
 * product shows the route's not-found page; the root loading.tsx starts the
 * response first, so its status stays 200 (Next.js "soft 404", checked with
 * curl for a browser and a crawler user agent).
 */
export async function generateMetadata({ params }: PageProps<"/products/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const result = await load(() => fetchProduct(slug));
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return { title: "Product" };
  }
  const name = result.data.name_en?.trim();
  if (!name) return { title: "Product" };
  const description = result.data.description_en?.trim().slice(0, 160) || `${name}, fresh from Kenyan farms, with today's price in KES.`;
  return { title: name, description };
}

/** The product page (D-084): photo, price, stock, Add button, description and the farm it comes from. */
export default async function ProductPage({ params }: PageProps<"/products/[slug]">) {
  return (
    <PageContainer className="py-8 md:py-12">
      <nav aria-label="Breadcrumb" className="mb-6 text-small">
        <Link href="/shop" className="font-semibold text-primary underline-offset-4 hover:underline">
          ← Back to the shop
        </Link>
      </nav>
      <Suspense fallback={<LoadingState label="Loading the product" rows={4} />}>
        <ProductDetailView params={params} />
      </Suspense>
    </PageContainer>
  );
}

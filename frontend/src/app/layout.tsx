import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { MockDataBanner } from "@/components/common/mock-data-banner";
import { SiteFooterWithData } from "@/components/layout/site-footer-with-data";
import { SiteHeaderWithData } from "@/components/layout/site-header-with-data";
import { SkipLink } from "@/components/layout/skip-link";
import { siteUrl } from "@/config/public-env";
import { BasketNoticeRegion } from "@/features/cart/basket-notice";

import { bricolage, figtree } from "./fonts";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "SokoFresh: fresh Kenyan groceries, delivered",
    template: "%s · SokoFresh",
  },
  description:
    "Fresh produce and groceries from named Kenyan farms, delivered in Nairobi and neighbouring counties. Pay with M-Pesa.",
  applicationName: "SokoFresh",
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#fbf8f1",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${bricolage.variable}`}>
      <body className="flex min-h-dvh flex-col">
        <SkipLink />
        <Providers>
          <MockDataBanner />
          <SiteHeaderWithData />
          {/* At least a screen tall, so the footer starts below the fold and sections streaming in
              do not push visible content (layout shift, re-review of PERF-2). */}
          <main id="main-content" tabIndex={-1} className="flex min-h-dvh flex-1 flex-col outline-none">
            {children}
          </main>
          <SiteFooterWithData />
          <BasketNoticeRegion />
        </Providers>
      </body>
    </html>
  );
}

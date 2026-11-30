import Link from "next/link";

import type { StoreInfo } from "@/features/catalogue/mappers";

import { PageContainer } from "./page-container";

/**
 * Footer (design: black band, cream text). Contact details come from store
 * settings; the design's sample values (WhatsApp 0700 000 000, till 000000)
 * are never shown (analysis D-7). Missing details are simply left out.
 */
export function SiteFooter({ info }: { info?: StoreInfo | null }) {
  const contacts = [
    info?.whatsappPhone ? { label: "WhatsApp", value: info.whatsappPhone, href: `https://wa.me/${info.whatsappPhone.replace(/\D/g, "")}` } : null,
    info?.supportPhone ? { label: "Phone", value: info.supportPhone, href: `tel:${info.supportPhone.replace(/[^\d+]/g, "")}` } : null,
    info?.supportEmail ? { label: "Email", value: info.supportEmail, href: `mailto:${info.supportEmail}` } : null,
  ].filter((c) => c !== null);
  return (
    <footer className="surface-dark mt-auto bg-ink text-cream">
      <PageContainer className="grid gap-6 py-10 text-small sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <p className="font-display text-[1.125rem] font-extrabold">{info?.storeName ?? "SokoFresh"}</p>
          {info?.openingHours ? <p>{info.openingHours}</p> : null}
        </div>
        <div className="flex flex-col gap-1">
          {contacts.length > 0 ? (
            <ul aria-label="Contact us" className="flex flex-col gap-1">
              {contacts.map((c) => (
                <li key={c.label}>
                  {c.label}:{" "}
                  <a href={c.href} className="underline underline-offset-2 hover:no-underline">
                    {c.value}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          <nav aria-label="Footer">
            <ul className="mt-1 flex gap-4">
              <li>
                <Link href="/shop" className="underline underline-offset-2 hover:no-underline">
                  Shop
                </Link>
              </li>
              <li>
                <Link href="/meal-kits" className="underline underline-offset-2 hover:no-underline">
                  Meal kits
                </Link>
              </li>
            </ul>
          </nav>
        </div>
        <p lang={info?.tagline ? undefined : "sw"} className="sm:text-right">
          {info?.tagline ?? "Karibu. Chakula kizuri, bei nzuri."}
        </p>
      </PageContainer>
    </footer>
  );
}

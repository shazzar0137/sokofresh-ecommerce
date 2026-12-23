import Link from "next/link";

import type { StoreInfo } from "@/features/catalogue/mappers";
import { normaliseKenyanMobile } from "@/utils/phone";

import { PageContainer } from "./page-container";

/** A plain address only: no spaces, no query characters (so no "?bcc=" tricks), one @ (review SEC-3). */
const EMAIL = /^[^\s@?&#:/]+@[^\s@?&#:/]+\.[^\s@?&#:/]+$/;
const digits = (value: string, min: number) => value.replace(/\D/g, "").length >= min;

/** A contact line, only when staff entered a value that makes a safe, working link. */
function contact(label: string, value: string | null | undefined, toHref: (v: string) => string | false) {
  if (!value) return null;
  const href = toHref(value);
  return href ? { label, value, href } : null;
}

/**
 * Footer (design: black band, cream text). Contact details come from store
 * settings; the design's sample values (WhatsApp 0700 000 000, till 000000)
 * are never shown (analysis D-7). Missing details are simply left out.
 */
export function SiteFooter({ info }: { info?: StoreInfo | null }) {
  const contacts = [
    // wa.me needs the international number without "+" or a leading 0 (review A11Y-2).
    contact("WhatsApp", info?.whatsappPhone, (v) => {
      const international = normaliseKenyanMobile(v);
      return international ? `https://wa.me/${international.slice(1)}` : false;
    }),
    contact("Phone", info?.supportPhone, (v) => digits(v, 9) && `tel:${v.replace(/[^\d+]/g, "")}`),
    contact("Email", info?.supportEmail, (v) => EMAIL.test(v) && `mailto:${v}`),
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
                  <a href={c.href} className="inline-flex min-h-11 items-center underline underline-offset-2 hover:no-underline md:min-h-6">
                    {c.value}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          <nav aria-label="Footer">
            <ul className="mt-1 flex gap-4">
              <li>
                <Link href="/shop" prefetch={false} className="inline-flex min-h-11 items-center underline underline-offset-2 hover:no-underline md:min-h-6">
                  Shop
                </Link>
              </li>
              <li>
                <Link href="/meal-kits" prefetch={false} className="inline-flex min-h-11 items-center underline underline-offset-2 hover:no-underline md:min-h-6">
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

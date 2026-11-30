import { MapPinned, Smartphone, Sprout, Truck, type LucideIcon } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";

/**
 * The green trust band under the hero (design p1), with the design-review
 * corrections: "Track your order" instead of "Live delivery tracking" (live
 * map tracking is a later feature, D-5), and no "Money back" claim until a
 * written refund policy page exists (D-16). "Pay when it arrives" only while
 * staff allow pay-on-delivery (A-5).
 */
export function TrustStrip({ payOnDelivery }: { payOnDelivery: boolean }) {
  const items: { icon: LucideIcon; text: string }[] = [
    { icon: Truck, text: "Track your order" },
    { icon: Sprout, text: "Know the farm behind every item" },
    ...(payOnDelivery ? [{ icon: Smartphone, text: "Pay when it arrives" }] : []),
    { icon: MapPinned, text: "Delivered across Nairobi and nearby counties" },
  ];
  return (
    <section aria-label="Why you can trust SokoFresh" className="surface-brand bg-brand text-brand-foreground">
      <PageContainer>
        <ul className="grid grid-cols-1 gap-x-6 gap-y-3 py-4 text-[0.9375rem] font-semibold sm:grid-cols-2 lg:flex lg:justify-between">
          {items.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-2">
              <Icon aria-hidden="true" className="size-5 shrink-0" />
              {text}
            </li>
          ))}
        </ul>
      </PageContainer>
    </section>
  );
}

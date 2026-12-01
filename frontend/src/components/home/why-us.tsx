import { Clock, Smartphone, Sunrise, Wheat, type LucideIcon } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { isPlaceholderContentEnabled } from "@/config/public-env";

/**
 * "Why Nairobi shops with us" (design p1). Pay on delivery only while staff
 * allow it (A-5); no refund promise before the refund policy exists (D-16).
 */
export function WhyUs({ payOnDelivery }: { payOnDelivery: boolean }) {
  const reasons: { icon: LucideIcon; title: string; text: string }[] = [
    ...(payOnDelivery
      ? [{ icon: Smartphone, title: "Pay on delivery", text: "Check your order, then pay by M-Pesa. No card needed." }]
      : []),
    { icon: Wheat, title: "Named farms", text: "Every product shows where it grew, so you can see who to thank." },
    // Slot cut-off times are not set yet (pending owner decision), so no "order by 2pm" promise.
    { icon: Clock, title: "Delivery slots", text: "Further out? Pick a delivery slot that suits you, and we bring your order then." },
    // The design's "Fresh guarantee" (refunds) waits for the written refund policy (D-16, FR-33).
    { icon: Sunrise, title: "Picked this morning", text: "We buy what the farmers harvested at dawn, so stock is limited and fresh." },
  ];
  return (
    <section aria-labelledby="why-title" className="bg-cream py-12 md:py-16">
      <PageContainer>
        <h2 id="why-title" className="font-display text-h1 font-extrabold text-ink">
          Why Nairobi shops with us
        </h2>
        <p className="mt-2 mb-6 text-sub text-ink-muted">The things that make a first order feel safe.</p>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {reasons.map(({ icon: Icon, title, text }) => (
            <li key={title} className="rounded-card bg-tint p-5">
              <Icon aria-hidden="true" className="mb-3 size-7 text-brand" />
              <h3 className="font-display text-h3 font-extrabold text-ink">{title}</h3>
              <p className="mt-1 text-small text-ink-muted">{text}</p>
            </li>
          ))}
        </ul>
        {isPlaceholderContentEnabled ? <PlaceholderTestimonial /> : null}
      </PageContainer>
    </section>
  );
}

/**
 * The one placeholder testimonial the owner approved for development (D-6).
 * It is not a real customer: it is labelled on the page and is switched off
 * in production builds (launch checklist: delete before launch; the
 * production-build check fails if it appears).
 */
export function PlaceholderTestimonial() {
  return (
    <figure data-placeholder-testimonial="" className="surface-accent mt-4 rounded-panel bg-accent p-6 text-accent-foreground md:p-8">
      <p className="mb-3 inline-block rounded-pill bg-card px-3 py-1 text-caption font-bold text-ink">
        Sample testimonial: placeholder, not a real customer
      </p>
      <blockquote>
        <p className="font-display text-h2 font-extrabold">
          “I used to wake at 5am for Wakulima market. Now my sukuma arrives while I’m making chai.”
        </p>
      </blockquote>
      <figcaption className="mt-3 text-small font-semibold">Wanjiku, Kilimani (sample)</figcaption>
    </figure>
  );
}

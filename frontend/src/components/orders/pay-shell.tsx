"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The frame of the pay panel's parts (pay-panel.tsx, pay-status.tsx): a section
 * titled by the payment state. After the customer sends a code, the next state's
 * heading takes focus so it is read out.
 */
export function PayShell({ title, focus, children }: { title: string; focus?: boolean; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus();
  }, [focus, title]);
  return (
    <section aria-labelledby="pay-heading" className="flex flex-col gap-3 rounded-card border-2 border-line bg-card p-4">
      <h2 id="pay-heading" ref={heading} tabIndex={-1} className="font-display text-h3 font-extrabold text-ink outline-none">
        {title}
      </h2>
      {children}
    </section>
  );
}

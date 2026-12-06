"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { Dialog } from "radix-ui";

import type { ZoneModel } from "@/features/catalogue/mappers";

import { BasketView } from "./basket-view";

/**
 * The basket slide-over (design p3), loaded the first time the header's
 * basket button is used (JS budget, KI-018). Full width on phones, a side
 * panel from tablet width. Radix Dialog traps focus, closes on Escape and
 * hides the rest of the page from screen readers; the shared message area
 * stays readable (aria-live regions are kept visible).
 */
export default function BasketDrawer({
  zones,
  mediaOrigins,
  onClose,
}: {
  zones: readonly ZoneModel[];
  mediaOrigins: readonly string[];
  onClose: () => void;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Dialog.Content
          onCloseAutoFocus={(event) => event.preventDefault()}
          // Pressing the shared message's Dismiss button must not close the basket (review A11Y-2).
          onInteractOutside={(event) => {
            if (event.target instanceof Element && event.target.closest("[data-basket-notice]")) event.preventDefault();
          }}
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-cream shadow-card outline-none sm:max-w-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-5 py-4">
            <Dialog.Title className="font-display text-h2 font-extrabold text-ink">Your basket</Dialog.Title>
            <Link href="/basket" onClick={onClose} className="order-last inline-flex min-h-11 w-full items-center text-small font-semibold text-ink underline underline-offset-2 sm:order-none sm:w-auto">
              Open the basket page
            </Link>
            <Dialog.Close className="inline-flex size-11 items-center justify-center rounded-pill text-ink hover:bg-tint">
              <X aria-hidden="true" className="size-6" />
              <span className="sr-only">Close basket</span>
            </Dialog.Close>
          </div>
          {/* Bottom room so the shared message never sits over the last controls (A11Y-2). */}
          <div className="flex-1 overflow-y-auto px-5 pt-4 pb-28">
            <BasketView zones={zones} mediaOrigins={mediaOrigins} headingLevel={3} layout="panel" onNavigate={onClose} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

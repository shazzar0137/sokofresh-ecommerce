"use client";

import { ChevronDown, MapPin } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";

import type { ZoneModel } from "@/features/catalogue/mappers";
import { cn } from "@/lib/utils";

import { useDeliveryArea } from "./delivery-area-store";
import { deliveryEstimate, deliveryFee } from "./delivery-messages";

/** Loaded on first use, and fetched early when the pointer or focus reaches the button. */
const loadDialog = () => import("./delivery-area-dialog");
// If the dialog's code can't be downloaded, say so instead of failing (review FR-1).
const DeliveryAreaDialog = lazy(() => loadDialog().catch(() => ({ default: DialogUnavailable })));

function DialogUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <div role="alert" className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md flex-wrap items-center gap-3 rounded-card bg-card p-4 text-small text-ink shadow-card">
      <p className="flex-1">We couldn’t open the list of delivery areas. Check your connection and reload the page.</p>
      <button type="button" onClick={onClose} className="min-h-11 font-semibold underline underline-offset-2">
        Close
      </button>
    </div>
  );
}

/**
 * Delivery-area picker (FE-01, FE-30, A-8, A-12): a button showing the chosen
 * area, opening a searchable list of the backend's delivery zones. No map and
 * no address here: Google Maps loads only on checkout and address screens (A-11).
 *
 * The dialog's code is not part of the page's first JavaScript (performance
 * budget, FE-62): it loads when the visitor shows intent (hover or focus) or
 * presses the button.
 */
export function DeliveryAreaPicker({
  zones,
  variant = "header",
  className,
}: {
  zones: readonly ZoneModel[];
  variant?: "header" | "hero";
  className?: string;
}) {
  const [selectedSlug, setSelectedSlug] = useDeliveryArea();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The dialog unmounts on close, so focus is put back on the button here (WCAG 2.4.3).
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const selected = zones.find((z) => z.slug === selectedSlug) ?? null;
  const buttonLabel = selected ? selected.name : "Choose your area";
  const prefetch = () => void loadDialog();

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex items-center gap-2 font-semibold text-ink",
          variant === "hero"
            ? "h-12 w-full justify-between rounded-control border-2 border-border-strong bg-card px-4 text-body sm:w-auto sm:min-w-44"
            : "h-11 rounded-pill px-2 text-[0.9375rem] hover:bg-tint",
          className,
        )}
      >
        {variant === "header" ? <MapPin aria-hidden="true" className="size-5 shrink-0" /> : null}
        <span>
          {variant === "header" ? <span className="sr-only">Delivery area: </span> : null}
          {buttonLabel}
          {variant === "hero" ? <span className="sr-only"> (change delivery area)</span> : null}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </button>
      {open ? (
        <Suspense fallback={null}>
          <DeliveryAreaDialog
            zones={zones}
            selectedSlug={selectedSlug}
            onSelect={(slug) => {
              setSelectedSlug(slug);
              close();
            }}
            onClose={close}
          />
        </Suspense>
      ) : null}
    </>
  );
}
/**
 * The hero's estimate line ("Usually arrives 45–75 minutes after you order")
 * for the chosen area, or a prompt to choose one.
 */
export function DeliveryEstimate({ zones, className }: { zones: readonly ZoneModel[]; className?: string }) {
  const [selectedSlug] = useDeliveryArea();
  const zone = zones.find((z) => z.slug === selectedSlug) ?? null;
  const estimate = zone ? deliveryEstimate(zone) : null;
  const fee = zone ? deliveryFee(zone) : null;
  return (
    <div aria-live="polite" className={cn("rounded-control bg-tint px-4 py-3 text-small", className)}>
      {estimate && zone ? (
        <>
          <p className="font-semibold text-brand">{estimate.headline}</p>
          <p className="text-ink-muted">
            {[fee, estimate.detail].filter(Boolean).join(". ")}
            {zone.isDemo ? " (sample fees and times)" : ""}
          </p>
        </>
      ) : (
        <p className="font-semibold text-ink">Choose your area to see delivery times and fees.</p>
      )}
    </div>
  );
}

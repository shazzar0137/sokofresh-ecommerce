"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Info, ShoppingBasket } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import { QuantityStepper } from "@/components/cart/quantity-stepper";
import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import type { ZoneModel } from "@/features/catalogue/mappers";
import { TILE_TONES, type TileTone } from "@/features/catalogue/tile-tones";
import { DeliveryAreaPicker } from "@/features/delivery/delivery-area-picker";
import { isAllowedImageUrl } from "@/config/media-origins";
import { cn } from "@/lib/utils";
import { formatKESOrDash } from "@/utils/money";

import { CheckoutButton } from "./checkout-button";
import { itemCount, lineName } from "./basket-messages";
import { dismissMerge, mergeSummary, useRememberedMerge } from "./merge-notice";
import { useBasket, type Basket, type BasketLine } from "./basket-query";
import { increaseBlockedReason } from "./line-limits";
import { runBasketChange, type BasketActions } from "./run-basket-change";


/**
 * The basket (F-4, design p3): lines with − n + controls, kit contents,
 * warnings, subtotal, delivery fee, free-delivery progress and total.
 * Used by the slide-over panel and the /basket page.
 *
 * Every amount is shown exactly as the API sent it (F-29): nothing is added
 * up here. The one calculation is the width of the free-delivery bar, a
 * picture of two numbers the API sent (threshold and amount still to go).
 */
export function BasketView({
  zones,
  mediaOrigins,
  headingLevel = 2,
  layout = "page",
  onNavigate,
}: {
  zones: readonly ZoneModel[];
  mediaOrigins: readonly string[];
  headingLevel?: 2 | 3;
  /** "panel": one column (slide-over); "page": two columns on wide screens. */
  layout?: "panel" | "page";
  /** Called when a link inside is followed (the panel closes itself). */
  onNavigate?: () => void;
}) {
  const { data: basket, isPending, isError, error, refetch, fetchStatus } = useBasket();
  const containerRef = useRef<HTMLDivElement>(null);
  // A removed row takes its buttons with it: keep keyboard focus in the basket (WCAG 2.4.3).
  const keepFocus = () => requestAnimationFrame(() => containerRef.current?.focus());

  if (isPending && fetchStatus === "paused") {
    // Offline before the first answer: say so instead of loading forever (review FR-7).
    return (
      <div role="status" className="flex flex-col items-start gap-3 rounded-card bg-surface p-4">
        <p className="text-body text-ink">You’re offline. Reconnect to see your basket.</p>
        <Button variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (isPending) return <LoadingState label="Loading your basket" rows={3} />;
  // A failed refresh keeps the basket already shown (review FR-2); only a basket
  // that never loaded is replaced by the error.
  const staleNote =
    isError && basket ? (
      <p role="status" className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
        We couldn’t refresh your basket; this is what we last heard from the shop.
        <button type="button" onClick={() => void refetch()} className="min-h-11 font-semibold text-ink underline underline-offset-2">
          Refresh
        </button>
      </p>
    ) : null;
  if (isError && !basket) {
    return <ErrorState error={error} title="We couldn't load your basket" onRetry={() => void refetch()} headingLevel={headingLevel} />;
  }
  if (basket.lines.length === 0) {
    return (
      <div ref={containerRef} tabIndex={-1} role="region" aria-label="Your basket" className="flex flex-col gap-4 outline-none">
        {staleNote}
        <BasketWarnings basket={basket} onHidden={keepFocus} />
        <EmptyState
          headingLevel={headingLevel}
          icon={<ShoppingBasket aria-hidden="true" className="size-10 text-ink/50" />}
          title="Your basket is empty"
          description="Add fresh produce and meal kits from the shop. Sign in to keep your basket on all your devices."
          action={
            <Button asChild>
              <Link href="/shop" prefetch={false} onClick={onNavigate}>
                Browse the shop
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      role="region"
      aria-label="Your basket"
      className={cn(
        "flex flex-col gap-5 outline-none",
        layout === "page" && "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:items-start lg:gap-8",
      )}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {staleNote}
        <BasketWarnings basket={basket} onHidden={keepFocus} />
        <PriceChangeReview basket={basket} onDone={keepFocus} />
        <ul aria-label={`Basket items, ${itemCount(basket.item_count)}`} className="flex flex-col divide-y divide-line border-y border-line">
          {basket.lines.map((line) => (
            <li key={line.id} className="py-3">
              <BasketLineRow line={line} mediaOrigins={mediaOrigins} onRemoved={keepFocus} />
            </li>
          ))}
        </ul>
      </div>
      <BasketSummary basket={basket} zones={zones} />
    </div>
  );
}

function BasketWarnings({ basket, onHidden }: { basket: Basket; onHidden: () => void }) {
  // The merge result is kept for this tab until dismissed (merge-notice.ts).
  const merged = useRememberedMerge();
  const summary = merged ? mergeSummary(merged) : null;
  const zoneGone = basket.warnings.some((w) => w.code === "zone_unavailable");
  if (!summary && !zoneGone) return null;
  return (
    <div className="flex flex-col gap-2">
      {summary ? (
        <Note tone={(merged?.quantity_capped ?? 0) > 0 || (merged?.lines_not_merged ?? 0) > 0 ? "warning" : "info"}>
          <span>{summary}</span>
          <Button
            size="sm"
            variant="outline"
            className="mt-2 self-start"
            onClick={() => {
              dismissMerge();
              onHidden(); // the button disappears: keep focus in the basket (integration review UI-4)
            }}
          >
            OK<span className="sr-only">, hide this message</span>
          </Button>
        </Note>
      ) : null}
      {zoneGone ? <Note tone="warning">We no longer deliver to your chosen area. Choose another area to see the delivery fee.</Note> : null}
    </div>
  );
}

function PriceChangeReview({ basket, onDone }: { basket: Basket; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const changed = basket.lines.filter((line) => line.warnings.some((w) => w.code === "price_changed"));
  if (changed.length === 0) return null;
  return (
    <Note tone="warning">
      <span>
        {changed.length === 1 ? "1 price has" : `${changed.length} prices have`} changed since you added {changed.length === 1 ? "it" : "them"}. The new
        prices are shown below.
      </span>
      <Button
        size="sm"
        variant="outline"
        className="mt-2 self-start"
        aria-disabled={busy || undefined}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          try {
            // The note removes itself: keep focus in the basket (review A11Y-8).
            if (await runBasketChange("your basket", (a) => a.acknowledgePriceChanges(queryClient))) onDone();
          } finally {
            setBusy(false);
          }
        }}
      >
        OK, got it
      </Button>
    </Note>
  );
}

function Note({ tone, children }: { tone: "info" | "warning"; children: ReactNode }) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div className={cn("flex gap-3 rounded-control px-4 py-3 text-small", tone === "warning" ? "bg-gold/25 text-ink" : "bg-tint text-ink")}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col">
        <span className="sr-only">{tone === "warning" ? "Important: " : "Note: "}</span>
        {children}
      </div>
    </div>
  );
}

function lineWarningText(line: BasketLine): string[] {
  return line.warnings.flatMap((w) => {
    if (w.code === "unavailable") {
      return [w.reason === "not_sold" ? "No longer on sale. It is not counted in your total; remove it when you are ready." : "Sold out right now. It is not counted in your total."];
    }
    if (w.code === "limited_stock") {
      // No number above the low-stock level (D-079, contract v0.3.3).
      if (w.available_quantity === null) {
        return [`Not all of these are available now: ${line.counted_quantity} counted in your total.`];
      }
      // 0 on an available line: the stock is taken by earlier lines in this basket (contract, 2026-12-05).
      if (w.available_quantity === 0) {
        return ["Other items in your basket (such as a meal kit) already use all of this item's stock, so it is not counted in your total. Lower the quantity or remove it."];
      }
      return [`Only ${w.available_quantity} available now: ${line.counted_quantity} counted in your total.`];
    }
    if (w.code === "price_changed") {
      return [`Price changed from ${formatKESOrDash(w.previous_price_kes)} to ${formatKESOrDash(w.price_kes)}.`];
    }
    return [];
  });
}

function BasketLineRow({ line, mediaOrigins, onRemoved }: { line: BasketLine; mediaOrigins: readonly string[]; onRemoved: () => void }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const item = line.kind === "meal_kit" ? line.meal_kit : line.product;
  const name = item?.name_en ?? "Item";
  const localName = item?.name_sw && item.name_sw.toLocaleLowerCase() !== name.toLocaleLowerCase() ? item.name_sw : null;
  const unit = line.kind === "product" ? line.product?.unit_label : "Meal kit";
  const warnings = lineWarningText(line);
  const tone = item?.tile_tone && item.tile_tone in TILE_TONES ? TILE_TONES[item.tile_tone as TileTone] : "bg-tint";
  const counted = line.is_available && line.counted_quantity > 0;
  const image = item?.image && isAllowedImageUrl(item.image.url, mediaOrigins) ? item.image : null;

  async function act(change: (actions: BasketActions) => Promise<boolean>, removes = false) {
    if (busy) return;
    setBusy(true);
    try {
      const ok = await runBasketChange(lineName(line), change);
      if (ok && removes) onRemoved();
    } finally {
      setBusy(false);
    }
  }
  const remove = () => void act((a) => a.removeFromBasket(queryClient, line), true);

  return (
    // Picture and details side by side; the controls get the full row below, so
    // with enlarged text they never push past the screen edge (WCAG 1.4.10).
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2" aria-busy={busy || undefined}>
      <div className={cn("relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-card", tone, !counted && "opacity-50")}>
        {image ? (
          <Image src={image.url} alt="" fill sizes="56px" className="object-cover" />
        ) : (
          <ShoppingBasket aria-hidden="true" strokeWidth={1.5} className="size-7 text-ink/45" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0">
            <p className="font-bold text-ink wrap-anywhere">
              {name}
              {localName ? (
                <>
                  <span className="sr-only">, </span>
                  <span lang="sw" className="ml-2 font-normal text-ink-muted">
                    {localName}
                  </span>
                </>
              ) : null}
            </p>
            <p className="text-small text-ink-muted">
              {unit ? `${unit} · ` : ""}
              {formatKESOrDash(line.unit_price_kes)} each
            </p>
          </div>
          <p className="font-bold text-ink tabular-nums">
            <span className="sr-only">Line total: </span>
            {counted ? formatKESOrDash(line.line_total_kes) : "Not counted"}
          </p>
        </div>
        {line.kind === "meal_kit" && line.meal_kit ? (
          <details className="text-small">
            <summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">What&rsquo;s in this kit</summary>
            <ul className="mt-1 list-disc pl-5 text-ink-muted">
              {line.meal_kit.items.map((kitItem) => (
                <li key={kitItem.product.slug}>
                  {kitItem.quantity > 1 ? `${kitItem.quantity} × ` : ""}
                  {kitItem.product.name_en}
                </li>
              ))}
            </ul>
            {line.kit_saving_kes > 0 ? <p className="mt-1 font-semibold text-brand">Saves {formatKESOrDash(line.kit_saving_kes)} on buying the items separately.</p> : null}
          </details>
        ) : null}
        {warnings.map((text) => (
          <p key={text} className="flex gap-2 text-small font-semibold text-ink">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
            {text}
          </p>
        ))}
      </div>
      <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
          <QuantityStepper
            quantity={line.quantity}
            itemName={lineName(line)}
            busy={busy}
            increaseBlockedReason={increaseBlockedReason(line)}
            reasonVisible={warnings.length === 0}
            onIncrease={() => void act((a) => a.changeQuantityBy(queryClient, line, 1))}
            onDecrease={() => (line.quantity <= 1 ? remove() : void act((a) => a.changeQuantityBy(queryClient, line, -1)))}
          />
          <button
            type="button"
            className="inline-flex h-11 items-center rounded-pill px-3 text-small font-semibold text-ink underline underline-offset-2 hover:bg-tint md:h-9"
            aria-disabled={busy || undefined}
            onClick={remove}
          >
            Remove <span className="sr-only">{lineName(line)}</span>
          </button>
      </div>
    </div>
  );
}

function BasketSummary({ basket, zones }: { basket: Basket; zones: readonly ZoneModel[] }) {
  const delivery = basket.delivery;
  return (
    <section aria-label="Basket summary" className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card lg:sticky lg:top-4">
      <dl className="flex flex-col gap-2 text-body">
        <Row label="Items" value={itemCount(basket.item_count)} />
        <Row label="Subtotal" value={formatKESOrDash(basket.subtotal_kes)} />
        {basket.kit_savings_kes > 0 ? <Row label="Meal-kit savings (included)" value={formatKESOrDash(basket.kit_savings_kes)} /> : null}
        {delivery ? (
          <Row label={`Delivery${basket.zone ? ` to ${basket.zone.name}` : ""}`} value={delivery.is_free || delivery.fee_kes === 0 ? "Free" : formatKESOrDash(delivery.fee_kes)} />
        ) : null}
      </dl>
      {delivery ? (
        <FreeDeliveryProgress delivery={delivery} />
      ) : (
        <div className="flex flex-col gap-2 rounded-control bg-tint p-3 text-small">
          <p className="font-semibold text-ink">Choose your delivery area to see the delivery fee and total.</p>
          {zones.length > 0 ? <DeliveryAreaPicker zones={zones} variant="hero" /> : null}
        </div>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-line pt-3">
        <span className="font-bold text-ink">Total</span>
        <span className="font-display text-h3 font-extrabold text-ink tabular-nums">
          {basket.total_kes === null ? (
            <>
              <span aria-hidden="true">—</span>
              {/* Read as words, not "dash" (review A11Y-11). */}
              <span className="sr-only">not known yet: choose your delivery area</span>
            </>
          ) : (
            formatKESOrDash(basket.total_kes)
          )}
        </span>
      </div>
      <p className="text-small text-ink-muted">Prices and stock are checked again at checkout.</p>
      <CheckoutButton />
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-semibold text-ink tabular-nums">{value}</dd>
    </div>
  );
}

/** "Add KES 410 more for free delivery" with the design's green bar. */
export function FreeDeliveryProgress({ delivery }: { delivery: NonNullable<Basket["delivery"]> }) {
  const threshold = delivery.free_delivery_threshold_kes;
  const toGo = delivery.amount_to_free_delivery_kes;
  if (threshold === null || toGo === null) return null;
  if (delivery.is_free || toGo === 0) {
    return <p className="font-semibold text-brand">You get free delivery.</p>;
  }
  const done = threshold > 0 ? Math.min(1, Math.max(0, (threshold - toGo) / threshold)) : 0;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-small font-semibold text-ink">Add {formatKESOrDash(toGo)} more for free delivery</p>
      <div aria-hidden="true" className="h-3 w-full overflow-hidden rounded-pill bg-line">
        <div className="h-full rounded-pill bg-brand" style={{ width: `${Math.round(done * 100)}%` }} />
      </div>
    </div>
  );
}

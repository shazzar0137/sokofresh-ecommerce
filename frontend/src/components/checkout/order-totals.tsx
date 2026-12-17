import { formatKESOrDash } from "@/utils/money";

/**
 * Totals exactly as the server sent them (quote, order or a 409's fresh
 * totals). The browser never adds anything up (the server decides prices,
 * fees and totals). A null fee or total (a 409 zone_unavailable) shows "—".
 */
export interface TotalsView {
  subtotal: number;
  kitSavings?: number;
  deliveryFee: number | null;
  total: number | null;
}

export function OrderTotals({
  totals,
  label = "Order total",
}: {
  totals: TotalsView;
  label?: string;
}) {
  return (
    // A named group (a <dl> itself can't carry a name).
    <div role="group" aria-label={label}>
      <dl className="flex flex-col gap-1.5 text-body text-ink">
        <div className="flex justify-between gap-4">
          <dt>Items</dt>
          <dd className="tabular-nums">{formatKESOrDash(totals.subtotal)}</dd>
        </div>
        {totals.kitSavings && totals.kitSavings > 0 ? (
          <div className="flex justify-between gap-4 text-small text-brand">
            <dt>Meal kit savings (already in the price)</dt>
            <dd className="tabular-nums">
              {formatKESOrDash(totals.kitSavings)}
            </dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4">
          <dt>Delivery</dt>
          <dd className="tabular-nums">
            {totals.deliveryFee === 0
              ? "Free"
              : formatKESOrDash(totals.deliveryFee)}
          </dd>
        </div>
        <div className="mt-1 flex justify-between gap-4 border-t-2 border-line pt-2 text-[1.0625rem] font-extrabold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatKESOrDash(totals.total)}</dd>
        </div>
      </dl>
    </div>
  );
}

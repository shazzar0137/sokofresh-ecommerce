import { statusWords } from "@/features/checkout/checkout-format";
import { cn } from "@/lib/utils";

const TONES: Record<string, string> = {
  awaiting_payment: "bg-gold/30 text-ink",
  confirmed: "bg-tint text-ink",
  preparing: "bg-tint text-ink",
  out_for_delivery: "bg-brand text-brand-foreground",
  delivered: "bg-brand text-brand-foreground",
  cancelled: "bg-line text-ink",
  expired: "bg-line text-ink",
};

export function OrderStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-h-7 items-center rounded-pill px-3 text-small font-bold",
        TONES[status] ?? "bg-line text-ink",
      )}
    >
      <span className="sr-only">Status:</span> {statusWords(status).label}
    </span>
  );
}

"use client";

import { Suspense, useEffect, useState } from "react";

import { LoadFailed, onDemand } from "@/components/checkout/on-demand";
import { LoadingState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import type { Order } from "@/features/checkout/checkout-api";
import { formatTime } from "@/features/checkout/checkout-format";
import { timeLeftWords, type PaymentView } from "@/features/payments/payment-view";
import { formatKES } from "@/utils/money";

import { PayShell } from "./pay-shell";

type CodeFormModule = typeof import("./pay-code-form");
let codeForm: CodeFormModule | undefined;
/** The code field downloads when the customer opens it (D-102). */
const CodeForm = onDemand(() =>
  import("./pay-code-form").then((m) => {
    codeForm = m;
    return m.CodeForm;
  }),
);
/** Orders whose code field the customer opened in this tab: it stays open as the panel changes. */
const opened = new Set<string>();

/** The pay panel's states with a code form (pay-status.tsx has the others). */
export type FormView = Extract<PaymentView, { kind: "waiting" | "ended" }>;

const ENDED_TITLES: Record<Extract<PaymentView, { kind: "ended" }>["reason"], string> = {
  time: "The time to pay has ended",
  not_found: "We couldn’t find your payment",
  cancelled: "This order was cancelled",
};

/**
 * The pay panel on the order page (F1, contract v0.5.0): where and how much to
 * pay, and the M-Pesa code field. Loaded only for orders that need it (D-102).
 * It shows what the server says; only staff mark a payment paid (ADR-0012). The
 * Pochi number and name are the owner's details: shown, never logged or sent elsewhere.
 */
export function PayPanel({ order, view, now, focus, onSent, onFocused }: { order: Order; view: FormView; now: number; focus?: boolean; onSent: () => void; onFocused?: () => void }) {
  useEffect(() => {
    codeForm?.settleKeptAttempt(order);
  }, [order]);
  const title =
    view.kind === "waiting" ? (view.lastRejected ? "We couldn’t find that payment" : "Pay with M-Pesa") : ENDED_TITLES[view.reason];
  // No more codes are taken after the third was not found: no field to offer.
  const entry =
    view.kind === "waiting"
      ? { open: "I’ve paid: enter the M-Pesa code", intro: "Send us the code from your M-Pesa message." }
      : view.reason !== "not_found"
        ? { open: "Already paid? Enter the M-Pesa code", intro: "Send us the code from your M-Pesa message and we’ll check it." }
        : null;
  return (
    <PayShell title={title} focus={focus} onFocused={onFocused}>
      <Body view={view} now={now} />
      {/* One place for the field in every state, so a code being typed survives the time running out. */}
      {entry ? <CodeEntry key={order.reference} order={order} open={entry.open} intro={entry.intro} onSent={onSent} /> : null}
    </PayShell>
  );
}

function Body({ view, now }: { view: FormView; now: number }) {
  if (view.kind === "ended") {
    const text =
      view.reason === "time"
        ? "This order won’t be delivered, and its items are going back on sale."
        : view.reason === "not_found"
          ? "We checked the codes you sent and couldn’t find the payments, so this order won’t be delivered. If you’ve paid, please contact us."
          : view.lastRejected
            ? "We couldn’t find the last code you sent."
            : "";
    return text ? <p className="text-ink">{text}</p> : null;
  }
  const left = timeLeftWords(view.until, now);
  return (
    <>
      {view.lastRejected ? (
        <p className="font-semibold text-accent">
          Check the code in your M-Pesa message and send it again.
          {view.attemptsLeft ? ` You can send ${view.attemptsLeft} more ${view.attemptsLeft === 1 ? "code" : "codes"}.` : ""}
        </p>
      ) : null}
      <p className="text-ink">Pay the exact amount with M-Pesa to our Pochi la Biashara:</p>
      <dl className="flex flex-col divide-y divide-line border-y border-line">
        <Detail label="Pochi la Biashara number" value={view.pochiNumber} copy={view.pochiNumber} copyLabel="Copy the Pochi number" />
        <Detail label="Name shown in M-Pesa" value={view.pochiName} />
        <Detail label="Amount" value={formatKES(view.total)} copy={String(view.total)} copyLabel="Copy the amount" />
        <Detail label="Order number" value={view.reference} />
      </dl>
      {left ? (
        <p className="text-ink">
          Time left to pay: about {left} (until {formatTime(view.until)}).
        </p>
      ) : null}
      <p className="text-small text-ink-muted">M-Pesa charges may apply.</p>
    </>
  );
}

function Detail({ label, value, copy, copyLabel }: { label: string; value: string; copy?: string; copyLabel?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className="flex flex-wrap items-center gap-2">
        <span className="font-bold tabular-nums text-ink wrap-anywhere">{value}</span>
        {copy && copyLabel ? <CopyButton text={copy} label={copyLabel} /> : null}
      </dd>
    </div>
  );
}

/** Copies a value; says "Copied" (read out), or how to copy by hand when the browser refuses. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = useState<"" | "copied" | "failed">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("copied");
    } catch {
      setSaid("failed");
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" aria-label={label} onClick={() => void copy()}>
        Copy
      </Button>
      <span role="status" className="text-small text-ink-muted">
        {said === "copied" ? "Copied" : said === "failed" ? "Couldn’t copy: select it and copy it yourself" : ""}
      </span>
    </span>
  );
}

/**
 * A button that opens the code field; its code downloads then (D-102). Pointing
 * at or focusing the button starts the download early.
 */
function CodeEntry({ order, open, intro, onSent }: { order: Order; open: string; intro: string; onSent: () => void }) {
  const reference = order.reference.toUpperCase();
  const [isOpen, setOpen] = useState(() => opened.has(reference));
  // The field takes focus only when the customer has just pressed the button (not when the panel re-opens it).
  const [pressed, setPressed] = useState(false);
  if (!isOpen) {
    return (
      <Button
        type="button"
        size="lg"
        className="self-start"
        onPointerEnter={CodeForm.preload}
        onFocus={CodeForm.preload}
        onClick={() => {
          opened.add(reference);
          // Sending a code shows the "checking" part next: start its download now, after this press.
          void import("./pay-status").catch(() => {});
          setPressed(true);
          setOpen(true);
        }}
      >
        {open}
      </Button>
    );
  }
  return (
    <LoadFailed title="The code field didn’t load" message="Check your connection, then reload the page. Your order is saved.">
      <Suspense fallback={<LoadingState label="Opening the code field" rows={1} />}>
        <CodeForm order={order} intro={intro} autoFocus={pressed} onSent={onSent} />
      </Suspense>
    </LoadFailed>
  );
}

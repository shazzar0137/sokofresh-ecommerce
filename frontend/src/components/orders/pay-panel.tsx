"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { ApiError, userMessageFor } from "@/api/errors";
import { Notice } from "@/components/checkout/notice";
import { TextField } from "@/components/forms/text-field";
import { Button } from "@/components/ui/button";
import { signInHref } from "@/features/authentication/return-path";
import type { Order } from "@/features/checkout/checkout-api";
import { formatTime } from "@/features/checkout/checkout-format";
import { submitPayment } from "@/features/payments/payment-api";
import { forgetAttempt, keptAttempt, paymentAttempt, sendPayment } from "@/features/payments/payment-attempt";
import { checkMpesaCode, timeLeftWords, type PaymentView } from "@/features/payments/payment-view";
import { formatKES } from "@/utils/money";

/**
 * The pay panel on the order page (F1, contract v0.5.0). Loaded only for orders
 * that need it, so it is not part of other pages (D-102). It shows what the
 * server says; only staff mark a payment paid (ADR-0012). The Pochi number and
 * name are the owner's personal data: shown, never logged or sent elsewhere.
 */
export function PayPanel({ order, view, now }: { order: Order; view: PaymentView; now: number }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // After the customer sends a code, focus the new state's heading so it is read out.
  const [sentCount, setSentCount] = useState(0);
  useEffect(() => {
    if (sentCount > 0) heading.current?.focus();
  }, [sentCount]);
  const sent = () => setSentCount((n) => n + 1);
  useSettleKeptAttempt(order);

  const title = TITLES[view.kind] ?? "Payment";
  const titleFor = view.kind === "ended" ? ENDED_TITLES[view.reason] : title;
  return (
    <section aria-labelledby="pay-heading" className="flex flex-col gap-3 rounded-card border-2 border-line bg-card p-4">
      <h2 id="pay-heading" ref={heading} tabIndex={-1} className="font-display text-h3 font-extrabold text-ink outline-none">
        {titleFor}
      </h2>
      <Body order={order} view={view} now={now} onSent={sent} />
    </section>
  );
}

const TITLES: Partial<Record<PaymentView["kind"], string>> = {
  waiting: "Pay with M-Pesa",
  details_unavailable: "Payment details aren’t available right now",
  checking: "We’re checking your payment",
  late_checking: "We’re checking your code",
  paid: "Payment received",
  refund_due: "We’ll send your money back",
  refunded: "Your refund has been sent",
};
const ENDED_TITLES: Record<Extract<PaymentView, { kind: "ended" }>["reason"], string> = {
  time: "The time to pay has ended",
  not_found: "We couldn’t find your payment",
  cancelled: "This order was cancelled",
};

function Body({ order, view, now, onSent }: { order: Order; view: PaymentView; now: number; onSent: () => void }) {
  switch (view.kind) {
    case "waiting": {
      const left = timeLeftWords(view.until, now);
      return (
        <>
          {view.lastRejected ? (
            <Notice tone="warning" title="We couldn’t find that payment">
              <p>
                Check the code in your M-Pesa message and send it again.
                {view.attemptsLeft !== null ? ` You can send ${view.attemptsLeft} more ${view.attemptsLeft === 1 ? "code" : "codes"}.` : ""}
              </p>
            </Notice>
          ) : null}
          <p className="text-ink">Pay the exact amount with M-Pesa to our Pochi la Biashara:</p>
          <dl className="flex flex-col divide-y divide-line border-y border-line">
            <Detail label="Pochi la Biashara number" value={view.pochiNumber} copy={view.pochiNumber} copyLabel="Copy the Pochi number" />
            <Detail label="Name shown in M-Pesa" value={view.pochiName} />
            <Detail label="Amount" value={formatKES(view.total)} copy={String(view.total)} copyLabel="Copy the amount" />
            <Detail label="Order number" value={view.reference} copy={view.reference} copyLabel="Copy the order number" />
          </dl>
          {left ? (
            <p className="text-ink">
              Time left to pay: about {left} (until {formatTime(view.until)}).
            </p>
          ) : null}
          <p className="text-small text-ink-muted">M-Pesa charges may apply.</p>
          <CodeForm order={order} intro="When you have paid, send us the code from your M-Pesa message." onSent={onSent} />
        </>
      );
    }
    case "details_unavailable":
      return (
        <p className="text-ink">
          Please check again in a few minutes.
          {view.until && timeLeftWords(view.until, now) ? ` We’re holding your items until ${formatTime(view.until)}.` : ""}
        </p>
      );
    case "checking":
      return <p className="text-ink">We’re matching your code with our M-Pesa statement. This page updates by itself.</p>;
    case "late_checking":
      return <p className="text-ink">This order has ended, so it won’t be delivered. If your money reached us, we’ll send it back.</p>;
    case "paid":
      return (
        <>
          <p className="text-ink">{order.status === "confirmed" ? "Thank you. Your order is confirmed." : "Thank you."}</p>
          {view.extraRefund === "due" ? (
            <Notice title="A refund is due">
              <p>We received another payment for this order. We’ll send that money back.</p>
            </Notice>
          ) : null}
          {view.extraRefund === "sent" ? (
            <Notice title="Your refund has been sent" />
          ) : null}
        </>
      );
    case "refund_due":
      return <p className="text-ink">We found your payment, and this order won’t be delivered.</p>;
    case "refunded":
      return null;
    case "ended":
      return (
        <>
          <p className="text-ink">
            {view.reason === "time" ? "This order won’t be delivered, and its items have gone back on sale. " : null}
            {view.reason === "not_found" ? "We checked the codes you sent and couldn’t find the payments, so this order won’t be delivered. " : null}
            {view.lastRejected && view.reason !== "not_found" ? "We couldn’t find the last code you sent. " : null}
          </p>
          {view.canSendCode ? <CodeForm order={order} intro="Already paid? Send us the code from your M-Pesa message and we’ll check it." onSent={onSent} /> : null}
        </>
      );
    default:
      return null;
  }
}

function Detail({ label, value, copy, copyLabel }: { label: string; value: string; copy?: string; copyLabel?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className="flex items-center gap-2">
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
    <span className="flex items-center gap-2">
      <Button type="button" variant="outline" size="sm" aria-label={label} onClick={() => void copy()}>
        Copy
      </Button>
      <span role="status" className="text-small text-ink-muted">
        {said === "copied" ? "Copied" : said === "failed" ? "Couldn’t copy: select it and copy it yourself" : ""}
      </span>
    </span>
  );
}

const REFUSALS: Partial<Record<string, string>> = {
  payment_not_expected: "This order is paid when it’s delivered, so there’s no code to send here.",
  order_already_paid: "We’ve already received the payment for this order.",
  payment_pending: "We’re still checking a code for this order. Please wait for that check.",
  payment_attempts_exhausted: "We can’t take more codes for this order. If you’ve paid, please contact us.",
  mpesa_code_used: "That code has already been used. Check the code in your M-Pesa message. If you think this is wrong, please contact us.",
  not_implemented: "You can’t send M-Pesa codes here yet. Please try again later.",
  idempotency_key_reused: "Please send the code again.",
  not_found: "We couldn’t find this order.",
};

type FormState = { kind: "idle" } | { kind: "sending" } | { kind: "unknown" } | { kind: "refused"; message: string; signIn?: boolean };

/**
 * The code field. A lost answer never says "not paid": the same code is sent
 * again with the same key (payment-attempt.ts), and the panel says we're checking.
 */
function CodeForm({ order, intro, onSent }: { order: Order; intro: ReactNode; onSent: () => void }) {
  const queryClient = useQueryClient();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(() => keptAttempt(order.reference)?.code ?? "");
  const [error, setError] = useState<string>();
  const [state, setState] = useState<FormState>(() => (keptAttempt(order.reference) ? { kind: "unknown" } : { kind: "idle" }));
  const [focusField, setFocusField] = useState(0);
  useEffect(() => {
    if (focusField > 0) field.current?.focus();
  }, [focusField]);
  const orderKey = ["orders", "detail", order.reference.toUpperCase()];

  const send = async (code: string) => {
    setState({ kind: "sending" });
    try {
      const updated = await sendPayment(paymentAttempt(order.reference, code), submitPayment);
      queryClient.setQueryData(orderKey, updated);
      setValue("");
      setState({ kind: "idle" });
      onSent();
    } catch (failure) {
      if (keptAttempt(order.reference)) {
        // Outcome unknown: maybe it arrived. Look at the order; never say "not paid".
        setState({ kind: "unknown" });
        void queryClient.invalidateQueries({ queryKey: orderKey });
        return;
      }
      if (failure instanceof ApiError && failure.code === "validation_error") {
        setError("The M-Pesa code has 10 letters and numbers. Check your M-Pesa message.");
        setState({ kind: "idle" });
        setFocusField((n) => n + 1);
        return;
      }
      const code = failure instanceof ApiError ? failure.code : "";
      if (code === "order_already_paid" || code === "payment_pending") void queryClient.invalidateQueries({ queryKey: orderKey });
      setState({
        kind: "refused",
        message: REFUSALS[code] ?? (code === "not_authenticated" ? "You’ve been signed out. Sign in again, then send your code." : userMessageFor(failure)),
        signIn: code === "not_authenticated",
      });
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (state.kind === "sending") return;
    const checked = checkMpesaCode(value);
    if ("error" in checked) {
      setError(checked.error);
      setFocusField((n) => n + 1);
      return;
    }
    setError(undefined);
    void send(checked.code);
  };

  const kept = keptAttempt(order.reference);
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3" aria-label="Send your M-Pesa code">
      <p className="text-ink">{intro}</p>
      {state.kind === "unknown" && kept ? (
        <Notice title="We’re checking your code">
          <p>We couldn’t hear back yet, so we don’t know if your code arrived. Sending the same code again is safe: it won’t be counted twice.</p>
          <Button type="button" variant="outline" size="md" className="self-start" onClick={() => void send(kept.code)}>
            Send it again
          </Button>
        </Notice>
      ) : null}
      {state.kind === "refused" ? (
        <div role="alert" className="text-body font-semibold text-accent">
          <p>{state.message}</p>
          {state.signIn ? (
            <a href={signInHref(`/orders/${encodeURIComponent(order.reference)}`)} className="font-semibold text-brand underline underline-offset-2">
              Sign in
            </a>
          ) : null}
        </div>
      ) : null}
      <TextField
        ref={field}
        name="mpesa_code"
        label="M-Pesa code"
        hint="The 10 letters and numbers at the start of your M-Pesa message."
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={40}
        value={value}
        error={error}
        onChange={(event) => {
          setValue(event.target.value);
          if (error) setError(undefined);
          if (state.kind === "refused") setState({ kind: "idle" });
        }}
      />
      <Button type="submit" size="lg" className="self-start" aria-disabled={state.kind === "sending" || undefined}>
        {state.kind === "sending" ? "Sending…" : "Send code"}
      </Button>
    </form>
  );
}

/** Forget a kept attempt once the order shows its code arrived. */
function useSettleKeptAttempt(order: Order) {
  useEffect(() => {
    const kept = keptAttempt(order.reference);
    if (kept && order.payments.some((p) => p.mpesa_code === kept.code)) forgetAttempt(order.reference);
  }, [order]);
}

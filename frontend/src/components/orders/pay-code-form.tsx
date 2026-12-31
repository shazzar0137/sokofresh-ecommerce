"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Notice } from "@/components/checkout/notice";
import { TextField } from "@/components/forms/text-field";
import { Button } from "@/components/ui/button";
import { signInHref } from "@/features/authentication/return-path";
import type { Order } from "@/features/checkout/checkout-api";
import { checkMpesaCode } from "@/features/payments/payment-view";

/**
 * The M-Pesa code field of the pay panel (F1, contract v0.5.0). Downloaded when
 * the customer opens it, keeping the order page's first view within 170 kB (D-102).
 *
 * The sending code (P-1 call, lost-answer rules, refusal words) downloads only
 * when the customer sends a code. Once loaded it stays loaded: an attempt whose
 * outcome is unknown lives in it.
 */
type Sender = typeof import("@/features/payments/send-code");
let sender: Sender | undefined;
async function loadSender(): Promise<Sender> {
  sender ??= await import("@/features/payments/send-code");
  return sender;
}

/** Forget a kept attempt once the order shows its code arrived (the panel calls it on every order change). */
export function settleKeptAttempt(order: Order): void {
  sender?.settle(order);
}

type FormState = { kind: "idle" } | { kind: "sending" } | { kind: "unknown"; code: string; signIn: boolean } | { kind: "refused"; message: string; signIn?: boolean };

/**
 * The code field. A lost answer never says "not paid": the same code is sent
 * again with the same key (payment-attempt.ts), and the panel says we're checking.
 */
export function CodeForm({ order, intro, autoFocus = false, onSent }: { order: Order; intro: ReactNode; autoFocus?: boolean; onSent: () => void }) {
  const queryClient = useQueryClient();
  const field = useRef<HTMLInputElement>(null);
  // A kept attempt whose code the order already shows is settled first, so no stale "checking" notice.
  const [value, setValue] = useState(() => {
    sender?.settle(order);
    return sender?.unknownCode(order.reference) ?? "";
  });
  const [error, setError] = useState<string>();
  const [state, setState] = useState<FormState>(() => {
    const code = sender?.unknownCode(order.reference);
    return code ? { kind: "unknown", code, signIn: false } : { kind: "idle" };
  });
  // Just opened by the customer's press: the field takes focus at once.
  const [focusField, setFocusField] = useState(autoFocus ? 1 : 0);
  useEffect(() => {
    if (focusField > 0) field.current?.focus();
  }, [focusField]);
  const orderKey = ["orders", "detail", order.reference.toUpperCase()];

  const send = async (code: string) => {
    setState({ kind: "sending" });
    let result: Awaited<ReturnType<Sender["sendCode"]>>;
    try {
      result = await (await loadSender()).sendCode(order.reference, code);
    } catch {
      // The sending code itself didn't download, so nothing was sent.
      setState({ kind: "refused", message: "We couldn’t send your code. Check your connection and try again." });
      return;
    }
    switch (result.kind) {
      case "sent":
        queryClient.setQueryData(orderKey, result.order);
        setValue("");
        setState({ kind: "idle" });
        onSent();
        return;
      case "unknown":
        // Maybe it arrived. Look at the order; never say "not paid".
        setState({ kind: "unknown", code: result.code, signIn: result.signIn });
        void queryClient.invalidateQueries({ queryKey: orderKey });
        return;
      case "invalid":
        setError("The M-Pesa code has 10 letters and numbers. Check your M-Pesa message.");
        setState({ kind: "idle" });
        setFocusField((n) => n + 1);
        return;
      case "refused":
        if (result.refresh) void queryClient.invalidateQueries({ queryKey: orderKey });
        setState({ kind: "refused", message: result.message, signIn: result.signIn });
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

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3" aria-label="Send your M-Pesa code">
      <p className="text-ink">{intro}</p>
      {/* Always present, so the "checking" outcome is read out when it appears. */}
      <div role="status">
        {state.kind === "unknown" ? (
          <Notice title="We’re checking your code">
            <p>We didn’t get a reply yet, so we don’t know if your code reached us. Sending the same code again is safe: it won’t be counted twice.</p>
            {state.signIn ? (
              <p>
                You’ve been signed out.{" "}
                <a href={signInHref(`/orders/${encodeURIComponent(order.reference)}`)} className="font-semibold text-brand underline underline-offset-2">
                  Sign in
                </a>
                , then send it again.
              </p>
            ) : null}
            <Button type="button" variant="outline" size="md" className="self-start" onClick={() => void send(state.code)}>
              Send it again
            </Button>
          </Notice>
        ) : null}
      </div>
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
        onFocus={() => void loadSender().catch(() => {})}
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

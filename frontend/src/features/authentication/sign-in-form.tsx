"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type RefObject } from "react";

import { PhoneField } from "@/components/forms/phone-field";
import { TextField } from "@/components/forms/text-field";
import { Button } from "@/components/ui/button";
import { privacyPolicyUrl, turnstileSiteKey } from "@/config/public-env";
import { announceBasket } from "@/features/cart/basket-notice";
import { tellOtherTabs } from "@/features/cart/basket-broadcast";
import { basketReadsSettled } from "@/features/cart/basket-query";
import { endSignInHold, startSignInHold } from "@/features/cart/sign-in-hold";
import { dismissMerge, markJustSignedIn, rememberMerge } from "@/features/cart/merge-notice";
import { checkKenyanMobile, formatKenyanMobileLocal } from "@/utils/phone";

import { AuthError, authMessageFor, confirmCode, requestCode } from "./allauth";
import { navigateFully } from "./full-navigation";
import { safeReturnPath } from "./return-path";
import { SESSION_QUERY_KEY, useSession } from "./session-query";
import { Turnstile, type TurnstileStatus } from "./turnstile";

/** The resend button waits this long after a code was sent (the backend's limits still decide). */
export const RESEND_WAIT_SECONDS = 60;

/** The code field's check: six digits, spaces around them ignored. */
export function checkCode(input: string): { code: string } | { error: string } {
  const code = input.trim();
  return /^\d{6}$/.test(code) ? { code } : { error: "Enter the 6-digit code from the SMS." };
}

/**
 * One text field with its own check, without a form library (D-102: the page
 * must stay under 170 kB). No message while typing before the first try; after
 * a try (or a message from the server) the message follows the typing. A failed
 * try moves focus to the field (WCAG 3.3.1).
 */
function useCheckedField(check: (value: string) => { error: string } | object, ref: RefObject<HTMLInputElement | null>) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [tried, setTried] = useState(false);
  // Stable, so effects that focus the field run only when their step changes.
  const focus = useCallback(() => ref.current?.focus(), [ref]);
  // A failed try focuses the field after its message is on the page, so a screen
  // reader reads the message with the field (review F0 accessibility L2).
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest > 0) focus();
  }, [focusRequest, focus]);
  const errorOf = (v: string) => {
    const result = check(v);
    return "error" in result ? (result.error as string) : undefined;
  };
  return {
    value,
    error,
    dirty: value !== "",
    onChange: (event: { target: { value: string } }) => {
      setValue(event.target.value);
      if (tried) setError(errorOf(event.target.value));
    },
    /** A submit: true when the value passes; otherwise shows the message and focuses the field. */
    submit(): boolean {
      setTried(true);
      const message = errorOf(value);
      setError(message);
      if (message) setFocusRequest((n) => n + 1);
      return !message;
    },
    /** A message from the server about this field. */
    fail(message: string) {
      setTried(true);
      setError(message);
      setFocusRequest((n) => n + 1);
    },
    focus,
    reset() {
      setTried(false);
      setValue("");
      setError(undefined);
    },
  };
}

/** "45 seconds", "9 minutes" */
export function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

function waitMessage(error: unknown): string {
  if (error instanceof AuthError && error.code === "too_many_requests" && error.retryAfterSeconds) {
    return `Too many codes have been requested for this number or from this connection. Please try again in ${formatWait(error.retryAfterSeconds)}.`;
  }
  return authMessageFor(error);
}

/**
 * A countdown in whole seconds. `start(seconds)` records the current time
 * itself, so the first value shown is right (not based on an older "now").
 */
function useCountdown(): [number, (seconds: number) => void] {
  const [range, setRange] = useState({ from: 0, until: 0 });
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (range.until <= range.from) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= range.until) clearInterval(timer); // no re-render every second after the wait (FR-5)
    }, 1000);
    return () => clearInterval(timer);
  }, [range]);
  const start = (seconds: number) => {
    const from = Date.now();
    setNow(from);
    setRange({ from, until: from + seconds * 1000 });
  };
  return [Math.max(0, Math.ceil((range.until - Math.max(now, range.from)) / 1000)), start];
}

/**
 * Phone + one-time code sign-in (F-1, F-2; CONTRACTS.md "Sign-in flow").
 * The first sign-in creates the account (S-1); nothing here says whether a
 * number already has one. After signing in, the guest basket is combined
 * with the saved one by the backend (D-064) and the customer goes back to the
 * page they came from (`next`, checked by safeReturnPath).
 */
const noSubscription = () => () => {};

export function SignInForm() {
  // The buttons work only once the page's JavaScript runs: a form sent before
  // that would be a plain browser submission (review SEC-2).
  const interactive = useSyncExternalStore(noSubscription, () => true, () => false);
  const search = useSearchParams();
  const next = safeReturnPath(search.get("next"));
  const queryClient = useQueryClient();
  const session = useSession();

  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [widgetKey, setWidgetKey] = useState(0);
  const [widgetStatus, setWidgetStatus] = useState<TurnstileStatus>("loading");
  const [formError, setFormError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const confirming = useRef(false);
  const [sending, setSending] = useState(false);
  const [secondsLeft, startCountdown] = useCountdown();
  const [resending, setResending] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const robotCheckRef = useRef<HTMLParagraphElement>(null);
  const cameFromCodeStep = useRef(false);

  const phoneRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const phoneField = useCheckedField(checkKenyanMobile, phoneRef);
  const codeField = useCheckedField(checkCode, codeRef);
  const [checkingCode, setCheckingCode] = useState(false);
  const focusPhone = phoneField.focus;
  const focusCode = codeField.focus;

  // Keep keyboard focus on the form as its parts change (WCAG 2.4.3, review A11Y-3).
  useEffect(() => {
    if (step === "code") {
      cameFromCodeStep.current = true;
      focusCode();
    } else if (cameFromCodeStep.current) {
      focusPhone();
    }
  }, [step, focusCode, focusPhone]);

  useEffect(() => {
    if (resending) robotCheckRef.current?.focus();
  }, [resending]);

  useEffect(() => {
    if (formError) errorRef.current?.focus();
  }, [formError]);

  /** A Turnstile token works once: every request gets a fresh widget afterwards. */
  function freshWidget() {
    setToken(null);
    setWidgetKey((key) => key + 1);
  }

  async function sendCode(e164: string): Promise<boolean> {
    if (!token) {
      setFormError("Please complete the “not a robot” check first.");
      return false;
    }
    setSending(true);
    setFormError(null);
    try {
      await requestCode(e164, token);
      startCountdown(RESEND_WAIT_SECONDS);
      return true;
    } catch (error) {
      if (error instanceof AuthError && error.code === "invalid_phone") {
        setStep("phone");
        phoneField.fail(authMessageFor(error));
      } else {
        setFormError(waitMessage(error));
        if (error instanceof AuthError && error.retryAfterSeconds) startCountdown(error.retryAfterSeconds);
      }
      return false;
    } finally {
      setSending(false);
      freshWidget();
    }
  }

  const onPhone = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!phoneField.submit()) return;
    const checked = checkKenyanMobile(phoneField.value);
    if (sending || !("e164" in checked)) return;
    if (await sendCode(checked.e164)) {
      setPhone(checked.e164);
      setStep("code");
    }
  };

  // One confirmation at a time: a double tap must not spend two of the code's tries (FR-3).
  const onCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (confirming.current) return;
    const checked = checkCode(codeField.value);
    if (!codeField.submit() || !("code" in checked)) return;
    confirming.current = true;
    setCheckingCode(true);
    void confirmStep(checked).finally(() => {
      confirming.current = false;
      setCheckingCode(false);
    });
  };

  async function confirmStep({ code }: { code: string }) {
    setFormError(null);
    // Basket changes in every tab wait until this sign-in is settled and its
    // one-time result has been read (Stage A FE-2, KI-028).
    startSignInHold();
    try {
      // A basket read already on its way carries the guest cookie; let it come
      // back first, so its answer cannot delete the signed-in cookie (KI-036).
      // New reads wait for the hold (basket-query.ts). The hold is renewed
      // after the wait, so a whole confirmation still fits in it.
      await basketReadsSettled();
      startSignInHold();
      const user = await confirmCode(code);
      startSignInHold(); // renewed for the basket read below (re-review SAF-2)
      setFinishing(true);
      // A result kept from an earlier sign-in in this tab is not this one's (re-review RR-2).
      dismissMerge();
      // The backend sends the "baskets combined" result once, on the next basket
      // answer. Read it here and keep it for this tab, so it survives the page
      // change whatever request comes first (reviews ARC-4, API-1). If the read
      // fails, sign-in still continues.
      try {
        const basket = await (await import("@/features/cart/basket-api")).getBasket();
        const merged = basket.warnings.find((w) => w.code === "basket_merged");
        if (merged) rememberMerge(merged);
      } catch {
        // The basket page still shows the combined basket itself.
      }
      markJustSignedIn(); // the next page says "You are signed in" with the result
      // Only now: setting the session swaps the form for "Continue", and leaving
      // before the basket read above would lose the one-time result (re-review RR-1).
      queryClient.setQueryData(SESSION_QUERY_KEY, user);
      tellOtherTabs("signed-in"); // other open tabs show the account and its basket
      navigateFully(next);
    } catch (error) {
      if (error instanceof AuthError && error.code === "incorrect_code") {
        codeField.fail(authMessageFor(error));
      } else if (error instanceof AuthError && (error.code === "too_many_requests" || error.code === "too_many_login_attempts")) {
        // At this step the customer is entering codes, not asking for them (FR-6).
        const wait = error.retryAfterSeconds ? ` Please wait ${formatWait(error.retryAfterSeconds)}, then ask for a new code.` : " Please wait a while, then ask for a new code.";
        setFormError(`Too many tries.${wait}`);
      } else {
        if (error instanceof AuthError && error.code === "code_expired") startCountdown(0);
        setFormError(authMessageFor(error));
      }
    } finally {
      endSignInHold();
    }
  }

  if (finishing) {
    return (
      <p role="status" className="text-body font-semibold">
        Signing you in…
      </p>
    );
  }

  // Already signed in (e.g. in another tab): replace the form only if nothing
  // has been typed yet; otherwise keep the customer's input and say so (FR-10).
  const typing = phoneField.dirty;
  const alreadySignedIn = Boolean(session.data) && (step === "code" || typing);
  const signedInNote = alreadySignedIn ? (
    <p role="status" className="text-small text-ink">
      You are already signed in.{" "}
      <a href={next} className="font-semibold underline underline-offset-2">
        Continue
      </a>
    </p>
  ) : null;

  if (session.data && !alreadySignedIn) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-body">
          You are signed in as <span className="font-semibold">{session.data.display || "your phone number"}</span>.
        </p>
        <Button asChild className="self-start">
          {/* A full page load, like after signing in (review SEC-3). */}
          <a href={next}>Continue</a>
        </Button>
      </div>
    );
  }

  if (!turnstileSiteKey) {
    return <p className="text-body font-semibold">Sign-in isn&rsquo;t available right now. Please try again later.</p>;
  }

  // Focused when it appears, so it is read once (not also a live alert; review A11Y-10).
  const errorBox = formError ? (
    <p ref={errorRef} tabIndex={-1} data-form-error className="rounded-control bg-accent/10 px-4 py-3 text-small font-semibold text-ink outline-none">
      <span className="sr-only">Problem: </span>
      {formError}
    </p>
  ) : null;

  const robotCheck = (
    <div className="flex flex-col gap-1">
      <p ref={robotCheckRef} tabIndex={-1} className="text-small font-semibold text-ink outline-none">
        Security check
      </p>
      <Turnstile siteKey={turnstileSiteKey} resetKey={widgetKey} onToken={setToken} onStatus={setWidgetStatus} />
      {/* Announced when it changes (review A11Y-5). */}
      <p role="status" className="text-small font-semibold text-ink">
        {widgetStatus === "error" ? "The security check couldn’t load. Check your connection, then reload the page." : null}
        {widgetStatus === "expired" ? "The check timed out. Please complete it again." : null}
      </p>
    </div>
  );

  if (step === "phone") {
    return (
      // method="post": even a submission without JavaScript never puts the number in the address (SEC-2).
      <form noValidate method="post" onSubmit={onPhone} className="flex flex-col gap-5">
        {signedInNote}
        {errorBox}
        <PhoneField
          label="Mobile number"
          hint="We’ll send you a 6-digit code by SMS. Any Kenyan mobile number, for example 0712 345 678."
          autoComplete="tel"
          name="phone"
          ref={phoneRef}
          value={phoneField.value}
          onChange={phoneField.onChange}
          error={phoneField.error}
        />
        {robotCheck}
        <PrivacyNotice />
        <Button
          type="submit"
          size="lg"
          aria-describedby={PRIVACY_NOTICE_ID}
          disabled={!interactive || secondsLeft > 0}
          aria-disabled={sending || undefined}
          aria-busy={sending || undefined}
          className="self-start"
        >
          {sending ? "Sending code…" : secondsLeft > 0 ? `Try again in ${formatWait(secondsLeft)}` : "Send code"}
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <form noValidate method="post" onSubmit={onCode} className="flex flex-col gap-5">
        {signedInNote}
        {errorBox}
        <TextField
          label="6-digit code"
          hint={phone ? `We sent it by SMS to ${formatKenyanMobileLocal(phone)}. It works for 5 minutes.` : undefined}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          name="code"
          ref={codeRef}
          value={codeField.value}
          onChange={codeField.onChange}
          error={codeField.error}
        />
        <Button type="submit" size="lg" aria-disabled={checkingCode || undefined} className="self-start">
          {checkingCode ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <div className="flex flex-col gap-3 border-t border-line pt-4">
        {secondsLeft > 0 ? (
          <p className="text-small text-ink-muted">Didn&rsquo;t get it? You can ask for a new code in {formatWait(secondsLeft)}.</p>
        ) : resending ? (
          <div className="flex flex-col gap-3">
            {robotCheck}
            <Button
              variant="outline"
              aria-disabled={sending || undefined}
              aria-busy={sending || undefined}
              className="self-start"
              onClick={async () => {
                if (sending || !phone) return;
                if (await sendCode(phone)) {
                  setResending(false);
                  codeField.reset();
                  announceBasket(`We sent a new code to ${formatKenyanMobileLocal(phone)}.`);
                  // After the reset has re-rendered the field (review A11Y-3).
                  requestAnimationFrame(() => codeField.focus());
                }
              }}
            >
              {sending ? "Sending…" : "Send the new code"}
            </Button>
          </div>
        ) : (
          <Button variant="outline" className="self-start" onClick={() => setResending(true)}>
            Send a new code
          </Button>
        )}
        <Button
          variant="ghost"
          className="self-start"
          onClick={() => {
            setStep("phone");
            startCountdown(0); // the resend wait was for the old number
            setResending(false);
            setFormError(null);
            codeField.reset();
          }}
        >
          Use a different number
        </Button>
      </div>
    </div>
  );
}

const PRIVACY_NOTICE_ID = "sign-in-privacy-notice";

/**
 * Told when the number is collected (Kenya Data Protection Act; owner decision
 * D-080, wording from the Phase 5 Stage A coordination §6). The Send button
 * refers to it, so screen readers hear it with the button.
 */
function PrivacyNotice() {
  const policy = privacyPolicyUrl ? (
    <a href={privacyPolicyUrl} className="font-semibold text-ink underline underline-offset-2">
      privacy policy
    </a>
  ) : (
    "privacy policy"
  );
  return (
    <p id={PRIVACY_NOTICE_ID} className="text-small text-ink-muted">
      We use your phone number to send your sign-in code and to identify your account and basket. We don&rsquo;t share it with anyone
      except our SMS provider, which delivers the code. See our {policy} for how long we keep your data and how to ask us to delete it.
    </p>
  );
}

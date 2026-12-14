"use client";

import { useEffect, useRef } from "react";

/**
 * Cloudflare Turnstile widget (bot check before an SMS code is sent; ADR-0011
 * item 8, CONTRACTS.md F-34).
 *
 * Uses Cloudflare's documented "explicit rendering" API directly
 * (https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/):
 * the script is added once, only on the sign-in page, and the widget is
 * rendered into our own element. A wrapper package (@marsidev/react-turnstile,
 * MIT) was evaluated; it was not added because this small component covers
 * what the sign-in form needs without a new dependency (D-070).
 *
 * The token goes in the `X-Turnstile-Token` header of the code request and can
 * be used once: after every request the parent changes `resetKey` to get a fresh one.
 * CSP: only the sign-in page allows https://challenges.cloudflare.com
 * (script-src, frame-src; security-headers.ts).
 */

export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  size?: "normal" | "flexible" | "compact";
  theme?: "light" | "dark" | "auto";
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
  "timeout-callback": () => void;
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

/** Loads Cloudflare's script once per page; later callers share the same promise. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("Turnstile needs a browser"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile did not start")));
    script.onerror = () => reject(new Error("Turnstile could not load"));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    scriptPromise = null; // let a later attempt try again (e.g. after the connection returns)
    throw error;
  });
  return scriptPromise;
}

export type TurnstileStatus = "loading" | "ready" | "verified" | "expired" | "error";

export function Turnstile({
  siteKey,
  resetKey,
  onToken,
  onStatus,
}: {
  siteKey: string;
  /** Change this to render a fresh widget (tokens can be used once). */
  resetKey: number;
  onToken: (token: string | null) => void;
  onStatus?: (status: TurnstileStatus) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Callbacks change on every render of the parent; the widget keeps the latest ones.
  const onTokenRef = useRef(onToken);
  const onStatusRef = useRef(onStatus);
  useEffect(() => {
    onTokenRef.current = onToken;
    onStatusRef.current = onStatus;
  });

  useEffect(() => {
    let widgetId: string | undefined;
    let cancelled = false;
    onTokenRef.current(null);
    onStatusRef.current?.("loading");
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !containerRef.current) return;
        widgetId = turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action: "sign-in",
          size: "flexible",
          theme: "light",
          callback: (token) => {
            onTokenRef.current(token);
            onStatusRef.current?.("verified");
          },
          "expired-callback": () => {
            onTokenRef.current(null);
            onStatusRef.current?.("expired");
          },
          "error-callback": () => {
            onTokenRef.current(null);
            onStatusRef.current?.("error");
          },
          "timeout-callback": () => {
            onTokenRef.current(null);
            onStatusRef.current?.("expired");
          },
        });
        onStatusRef.current?.("ready");
      })
      .catch(() => {
        if (!cancelled) onStatusRef.current?.("error");
      });
    return () => {
      cancelled = true;
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    };
  }, [siteKey, resetKey]);

  return <div ref={containerRef} className="min-h-[65px] w-full" />;
}

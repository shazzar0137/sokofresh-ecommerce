"use client";

import { UserRound } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";

import { cn } from "@/lib/utils";

const loadPanel = () => import("./account-panel");
const AccountPanel = lazy(loadPanel);

/**
 * The header's compact Account menu (F-1): a button that shows or hides a
 * small panel ("disclosure" pattern) with the sign-in state and "Sign in" or
 * "Sign out". The panel's code, and the session check, load on first use:
 * no page pays for them until the visitor asks (JS budget, KI-018).
 * Escape or a click outside closes it and focus returns to the button.
 */
export function AccountButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onPointerEnter={() => void loadPanel()}
        onFocus={() => void loadPanel()}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-11 shrink-0 items-center gap-2 rounded-pill px-3 font-semibold text-ink hover:bg-tint"
      >
        <UserRound aria-hidden="true" className="size-5" />
        <span className="sr-only lg:not-sr-only">Account</span>
      </button>
      {open ? (
        <div id={panelId} className="absolute right-0 top-full z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-card bg-card p-4 shadow-card">
          <Suspense fallback={<p className="text-small text-ink-muted">Loading…</p>}>
            <AccountPanel
              onDone={() => {
                setOpen(false);
                buttonRef.current?.focus();
              }}
            />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}

"use client";

import { UserRound } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";

import { cn } from "@/lib/utils";

const loadPanel = () => import("./account-panel");
// A panel whose code can't be downloaded still offers a way on (review FR-1).
const AccountPanel = lazy(() => loadPanel().catch(() => ({ default: PanelUnavailable })));

function PanelUnavailable() {
  return (
    <p className="text-small text-ink">
      We couldn’t load your account details. Check your connection and reload the page, or{" "}
      <a href="/sign-in" className="font-semibold underline underline-offset-2">
        go to Sign in
      </a>
      .
    </p>
  );
}

/**
 * The header's compact Account menu (F-1): a button that shows or hides a
 * small panel ("disclosure" pattern) with the sign-in state and "Sign in" or
 * "Sign out". The panel's code, and the session check, load on first use:
 * no page pays for them until the visitor asks (JS budget, KI-018).
 * Escape or a click outside closes it and focus returns to the button;
 * moving focus out of it (Tab) closes it too (review A11Y-9).
 * On phones the panel spans the header's width, so it never runs off the
 * screen (WCAG 1.4.10, review A11Y-1). Before the page is interactive the
 * button is a plain link to the sign-in page (review UX-9).
 */
export default function AccountMenu({ className }: { className?: string }) {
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

  const label = (
    <>
      <UserRound aria-hidden="true" className="size-5" />
      <span className="sr-only lg:not-sr-only">Account</span>
    </>
  );
  const buttonClass = "inline-flex h-11 shrink-0 items-center gap-2 rounded-pill px-3 font-semibold text-ink hover:bg-tint";

  return (
    <div
      ref={rootRef}
      // From desktop up the panel opens under this button (KI-035b); on tablets it keeps to the
      // header's right edge (the header may wrap there, e.g. with 200% text), on phones it spans the header.
      className={cn("lg:relative", className)}
      onBlur={(event) => {
        // While the panel is still loading it has nothing to focus, so Tab passes
        // it by: keep it open then, so it can still be reached (ADV-F-4).
        const ready = document.getElementById(panelId)?.querySelector("a[href], button") != null;
        if (open && ready && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onPointerEnter={() => void loadPanel()}
        onFocus={() => void loadPanel()}
        onClick={() => setOpen((value) => !value)}
        className={buttonClass}
      >
        {label}
      </button>
      {open ? (
        <div id={panelId} data-account-panel className="absolute inset-x-4 top-full z-30 mt-2 rounded-card bg-card p-4 shadow-card md:inset-x-auto md:right-6 md:w-[min(20rem,calc(100vw-3rem))] lg:right-0">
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

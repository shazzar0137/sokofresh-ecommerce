"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { announceBasket } from "@/features/cart/basket-notice";
import { BASKET_QUERY_KEY } from "@/features/cart/basket-query";
import { tellOtherTabs } from "@/features/cart/basket-broadcast";
import { dismissMerge } from "@/features/cart/merge-notice";

import { authMessageFor, signOut } from "./allauth";
import { signInHref } from "./return-path";
import { SESSION_QUERY_KEY, useSession } from "./session-query";

/**
 * The Account panel's contents (loaded on first use, see account-button.tsx).
 * Signed out: a link to sign in that returns here afterwards. Signed in: the
 * masked number from the backend ("+2547*****111"; the full number is never
 * shown or stored here) and "Sign out".
 *
 * Signing out keeps the customer's basket saved on the server; this browser
 * then starts an empty guest basket (F-30), so the basket is read again.
 */
export default function AccountPanel({ onDone }: { onDone: () => void }) {
  const session = useSession({ recheck: true });
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = `${pathname}${search.size ? `?${search.toString()}` : ""}`;

  if (session.isPending) return <p className="text-small text-ink-muted">Checking your account…</p>;
  if (session.isError) {
    return (
      <div className="flex flex-col gap-2 text-small">
        <p>{authMessageFor(session.error)}</p>
        <Button size="sm" variant="outline" onClick={() => void session.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const user = session.data;
  if (!user) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-small text-ink-muted">Sign in with your phone number to keep your basket on all your devices.</p>
        <Button asChild block>
          {/* A full page load on purpose: only /sign-in's own CSP allows Turnstile (D-070). */}
          <a href={signInHref(here)}>Sign in</a>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-small text-ink">
        Signed in as <span className="font-semibold tabular-nums">{user.display || "your phone number"}</span>
      </p>
      <Button asChild variant="light" block>
        <Link href="/orders" onClick={onDone}>
          Your orders
        </Link>
      </Button>
      {error ? (
        <p role="alert" className="text-small font-semibold text-accent">
          {error}
        </p>
      ) : null}
      <Button
        variant="outline"
        block
        aria-disabled={busy || undefined}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            await signOut();
            queryClient.setQueryData(SESSION_QUERY_KEY, null);
            // Nor its addresses, quotes and orders (integration review SEC-001).
            queryClient.removeQueries({ queryKey: ["checkout"] });
            queryClient.removeQueries({ queryKey: ["orders"] });
            dismissMerge(); // nothing about the account's basket stays in this tab (re-review RR-2)
            tellOtherTabs("signed-out"); // nor in the shop's other open tabs (ADV-F-1)
            // Remove the account's basket from the screen at once, then read the new
            // (empty) guest basket: on a shared phone nothing of it stays (SEC-5).
            await queryClient.resetQueries({ queryKey: BASKET_QUERY_KEY });
            announceBasket("You are signed out. Your basket is saved in your account for next time.");
            onDone();
          } catch (caught) {
            setError(authMessageFor(caught));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Signing out…" : "Sign out"}
      </Button>
    </div>
  );
}

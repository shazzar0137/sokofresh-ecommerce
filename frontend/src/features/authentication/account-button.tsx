"use client";

import { UserRound } from "lucide-react";
import { lazy, Suspense, useSyncExternalStore } from "react";

const noSubscription = () => () => {};

/** The same look as the menu's button. */
function SignInLink({ className }: { className?: string }) {
  return (
    <div className={className}>
      <a href="/sign-in" className="inline-flex h-11 shrink-0 items-center gap-2 rounded-pill px-3 font-semibold text-ink hover:bg-tint">
        <UserRound aria-hidden="true" className="size-5" />
        <span className="sr-only lg:not-sr-only">Account</span>
      </a>
    </div>
  );
}

// A chunk that cannot load leaves the plain link (review ARC-1).
const AccountMenu = lazy(() => import("./account-menu").catch(() => ({ default: SignInLink })));

/**
 * The header's Account control (F-1). Before the page is interactive, and in
 * the page's first JavaScript, it is a plain link to the sign-in page (review
 * UX-9); the menu itself (account-menu.tsx) loads straight after the page
 * (JS budget, KI-018, D-072).
 */
export function AccountButton({ className }: { className?: string }) {
  const interactive = useSyncExternalStore(noSubscription, () => true, () => false);
  if (!interactive) return <SignInLink className={className} />;
  return (
    <Suspense fallback={<SignInLink className={className} />}>
      <AccountMenu className={className} />
    </Suspense>
  );
}

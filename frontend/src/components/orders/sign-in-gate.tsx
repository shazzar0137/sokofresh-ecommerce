"use client";

import type { ReactNode } from "react";

import { ErrorState } from "@/components/common/error-state";
import { EmptyState, LoadingState } from "@/components/common/states";
import { useSession } from "@/features/authentication/session-query";
import { signInHref } from "@/features/authentication/return-path";

/** Order pages are for the signed-in customer only; the server scopes every read to them (no IDOR). */
export function SignInGate({
  path,
  what,
  headingLevel = 2,
  children,
}: {
  path: string;
  what: string;
  headingLevel?: 1 | 2;
  children: ReactNode;
}) {
  const session = useSession({ recheck: true });
  if (session.isPending)
    return <LoadingState label="Checking you’re signed in" rows={2} />;
  if (session.isError)
    return (
      <ErrorState
        title="We couldn’t check your sign-in"
        error={session.error}
        onRetry={() => void session.refetch()}
        headingLevel={headingLevel}
      />
    );
  if (!session.data) {
    return (
      <EmptyState
        headingLevel={headingLevel}
        title={`Sign in to see ${what}`}
        description="Sign in with the phone number you ordered with."
        action={
          <a
            href={signInHref(path)}
            className="inline-flex min-h-12 items-center rounded-control bg-brand px-6 font-semibold text-brand-foreground"
          >
            Sign in
          </a>
        }
      />
    );
  }
  return <>{children}</>;
}

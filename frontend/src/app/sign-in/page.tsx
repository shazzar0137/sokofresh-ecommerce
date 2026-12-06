import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingState } from "@/components/common/states";
import { PageContainer } from "@/components/layout/page-container";
import { SignInForm } from "@/features/authentication/sign-in-form";

export const metadata: Metadata = {
  title: "Sign in or create an account",
  robots: { index: false },
};

/**
 * Sign in with a phone number and an SMS code (F-1). The only page that loads
 * Cloudflare Turnstile, and the only page whose CSP allows it (KI-015, D-070).
 */
export default function SignInPage() {
  return (
    <div className="py-8 md:py-12">
      <PageContainer className="max-w-lg">
        <h1 className="mb-2 font-display text-h1 font-extrabold text-ink">Sign in or create an account</h1>
        <p className="mb-6 text-sub text-ink-muted">
          Use your phone number and we&rsquo;ll text you a code: no password needed. New to SokoFresh? The same steps create your account.
        </p>
        <Suspense fallback={<LoadingState label="Loading sign-in" rows={2} />}>
          <SignInForm />
        </Suspense>
      </PageContainer>
    </div>
  );
}

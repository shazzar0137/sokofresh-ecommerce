import { ApiError } from "@/api/errors";
import { ErrorState } from "@/components/common/error-state";
import { signInHref } from "@/features/authentication/return-path";

/**
 * A checkout read that failed. A 401 means the sign-in ended (for example in
 * another tab): trying again cannot help, so it offers a sign-in that comes
 * back here (KI-049, review I-12). Anything else offers Try again.
 */
export function CheckoutLoadError({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.code === "not_authenticated") {
    return (
      <ErrorState
        title="Please sign in again"
        message="Your sign-in has ended. Your basket is saved: sign in to finish your order."
        headingLevel={3}
        action={
          <a href={signInHref("/checkout")} className="inline-flex min-h-12 items-center rounded-control bg-brand px-6 font-semibold text-brand-foreground">
            Sign in
          </a>
        }
      />
    );
  }
  return <ErrorState title={title} error={error} onRetry={onRetry} headingLevel={3} />;
}

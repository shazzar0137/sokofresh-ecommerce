import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The basket's Checkout link (F-7; Phase 6 checkout, plan §8). A plain link,
 * not client-side navigation: /checkout has its own security policy (Google
 * Maps on the address step) and the browser keeps the policy of the page it
 * first loaded. Signed-out visitors are asked to sign in on the checkout page.
 */
export function CheckoutButton() {
  return (
    <a href="/checkout" className={cn(buttonVariants({ size: "lg", block: true }))}>
      Checkout
    </a>
  );
}

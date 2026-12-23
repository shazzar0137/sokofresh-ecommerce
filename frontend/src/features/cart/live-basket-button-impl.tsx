"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ComponentType } from "react";

import { BasketButton } from "@/components/navigation/basket-button";
import { navigateFully } from "@/features/authentication/full-navigation";
import { SESSION_QUERY_KEY } from "@/features/authentication/session-query";
import type { ZoneModel } from "@/features/catalogue/mappers";

import { announceBasket } from "./basket-notice";
import type DrawerComponent from "./basket-drawer";
import { onOtherTabs } from "./basket-broadcast";
import { BASKET_QUERY_KEY, useBasket } from "./basket-query";
import { dismissMerge, mergeSummary, rememberedMerge, rememberMerge, takeJustSignedIn } from "./merge-notice";
import { useBasketZoneSync } from "./basket-zone-sync";

const loadDrawer = () => import("./basket-drawer");
// If the drawer's code can't be downloaded, open the basket page instead of
// failing (review FR-1).
const BasketDrawer = lazy<ComponentType<ComponentProps<typeof DrawerComponent>>>(() =>
  loadDrawer().catch(() => ({ default: OpenBasketPage })),
);

function OpenBasketPage() {
  useEffect(() => navigateFully("/basket"), []);
  return null;
}
const noSubscription = () => () => {};

/**
 * The header's basket button with the live item count (F-5) from the server
 * basket. Before the page's JavaScript runs it is a plain link to /basket;
 * afterwards it opens the slide-over basket (F-4), whose code loads on first
 * intent. On the /basket page itself it stays a link. Also keeps the delivery
 * area in step with the basket (F-6).
 *
 * Count changes are announced through the shared message area by the action
 * that changed them, not here (one live region, review A11Y-4).
 */
export default function LiveBasketButtonImpl({ zones, mediaOrigins }: { zones: readonly ZoneModel[]; mediaOrigins: readonly string[] }) {
  const { data: basket } = useBasket();
  useBasketZoneSync(basket);
  const queryClient = useQueryClient();

  // Another tab changed the basket, signed in or signed out (ADV-F-1, ADV-F-2).
  useEffect(
    () =>
      onOtherTabs((event) => {
        if (event === "signed-out") {
          // Stop showing the account's basket and number at once (shared phones).
          queryClient.setQueryData(SESSION_QUERY_KEY, null);
          queryClient.removeQueries({ queryKey: ["checkout"] });
          queryClient.removeQueries({ queryKey: ["orders"] });
          dismissMerge();
          void queryClient.resetQueries({ queryKey: BASKET_QUERY_KEY });
          return;
        }
        if (event === "signed-in") void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: BASKET_QUERY_KEY });
      }),
    [queryClient],
  );

  // After signing in: say so, and keep the one-time "baskets combined" result
  // until the customer dismisses it (reviews ARC-4, API-1, UX-8).
  useEffect(() => {
    if (!basket) return;
    const fresh = basket.warnings.find((w) => w.code === "basket_merged");
    if (fresh) rememberMerge(fresh);
    const signedIn = takeJustSignedIn();
    // Usually kept by the sign-in page before it left (sign-in-form.tsx).
    const merged = fresh ?? (signedIn ? rememberedMerge() : null);
    const summary = merged ? mergeSummary(merged) : null;
    if (signedIn || (fresh && summary)) announceBasket([signedIn ? "You are signed in." : null, summary].filter(Boolean).join(" "));
  }, [basket]);
  const pathname = usePathname();
  // false on the server and during hydration, true afterwards (no mismatch).
  const enhanced = useSyncExternalStore(noSubscription, () => true, () => false);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const count = basket?.item_count;
  if (!enhanced || pathname === "/basket") return <BasketButton count={count} />;

  const close = () => {
    setOpen(false);
    // The drawer unmounts on close, so focus goes back to the button here (WCAG 2.4.3).
    requestAnimationFrame(() => triggerRef.current?.focus());
  };
  return (
    <>
      <BasketButton
        count={count}
        asButton
        ref={triggerRef}
        expanded={open}
        onIntent={() => void loadDrawer()}
        onClick={() => setOpen(true)}
      />
      {open ? (
        <Suspense fallback={null}>
          <BasketDrawer zones={zones} mediaOrigins={mediaOrigins} onClose={close} />
        </Suspense>
      ) : null}
    </>
  );
}

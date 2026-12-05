"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";

import { announceBasket } from "./basket-notice";

export const CHECKOUT_SOON_MESSAGE = "Checkout opens soon. Your basket is saved, so everything will still be here when ordering opens.";

/**
 * The basket's Checkout button (F-7). Checkout, addresses and payment are
 * Phase 6–7, so the button only explains that; there is no checkout code here.
 * The explanation appears next to the button and stays (linked to the button);
 * screen readers hear it through the shared message area (basket-notice.tsx).
 */
export function CheckoutButton() {
  const [shown, setShown] = useState(false);
  const noteId = useId();
  return (
    <div className="flex flex-col gap-2">
      <Button size="lg" block aria-describedby={shown ? noteId : undefined} onClick={() => {
          setShown(true);
          announceBasket(CHECKOUT_SOON_MESSAGE);
        }}>
        Checkout
      </Button>
      <p id={noteId} className="text-small font-semibold text-ink">
        {shown ? CHECKOUT_SOON_MESSAGE : null}
      </p>
    </div>
  );
}

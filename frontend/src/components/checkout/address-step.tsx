"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Suspense, useRef, useState, useTransition } from "react";

import { LoadingState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import type { ZoneModel } from "@/features/catalogue/mappers";
import type { Address } from "@/features/checkout/checkout-api";
import { ADDRESSES_QUERY_KEY, useAddresses } from "@/features/checkout/checkout-queries";

import { CheckoutLoadError } from "./load-error";
import { Notice } from "./notice";
import { LoadFailed, onDemand } from "./on-demand";

/** The new-address form loads when it is needed: at once with no saved address, else on "Add a new address" (D-102). */
const AddressForm = onDemand(() => import("./address-form").then((m) => m.AddressForm));

export interface AddressStepProps {
  zones: readonly ZoneModel[];
  basketZone: string | null;
  selected: string | null;
  /** A problem from a later step that sent the customer back here (zone closed, pin no longer in its area). */
  notice: string | null;
  onContinue: (address: Address) => void;
}

/** Step 1: choose a saved address, or add one (the map loads only then). */
export function AddressStep({ zones, basketZone, selected, notice, onContinue }: AddressStepProps) {
  const queryClient = useQueryClient();
  const addresses = useAddresses();
  const [choice, setChoice] = useState<string | null>(selected);
  const [adding, setAdding] = useState(false);
  const [missingChoice, setMissingChoice] = useState(false);
  /** Opening or cancelling the form removes the pressed button, so focus moves to what replaced it. */
  const moveFocus = useRef<"add" | null>(null);
  /** The form loads on demand, so it focuses its own heading once it is there (WCAG 2.4.3). */
  const [focusForm, setFocusForm] = useState(false);
  // "Add a new address" waits for the form's code with the button still there and focused,
  // so focus never drops to the page while it downloads (review F0 accessibility M2).
  const [opening, startOpening] = useTransition();
  const focusOnArrival = (what: "add") => (el: HTMLElement | null) => {
    if (!el || moveFocus.current !== what) return;
    moveFocus.current = null;
    el.focus();
  };

  if (addresses.isPending) return <LoadingState label="Loading your addresses" rows={2} />;
  if (addresses.isError) {
    return <CheckoutLoadError title="We couldn’t load your addresses" error={addresses.error} onRetry={() => void addresses.refetch()} />;
  }

  const list = addresses.data;
  const showForm = adding || list.length === 0;
  const current = list.find((a) => a.id === choice) ?? null;

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <div role="alert">
          <Notice tone="warning" title={notice} />
        </div>
      ) : null}
      {list.length > 0 ? (
        <fieldset className="flex flex-col gap-2" aria-describedby={missingChoice ? "address-missing" : undefined}>
          <legend className="mb-1 font-semibold text-ink">Your saved addresses</legend>
          {list.map((address) => (
            <label
              key={address.id}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border-2 border-line bg-card p-3 has-checked:border-brand"
            >
              <input
                type="radio"
                name="checkout-address"
                value={address.id}
                checked={choice === address.id}
                onChange={() => {
                  setChoice(address.id);
                  setMissingChoice(false);
                }}
                className="mt-1 size-5 shrink-0 accent-brand"
              />
              <span className="flex min-w-0 flex-col">
                <span className="font-bold text-ink wrap-anywhere">{address.label || address.address_text}</span>
                {address.label ? <span className="text-ink wrap-anywhere">{address.address_text}</span> : null}
                {address.landmark ? <span className="text-small text-ink-muted wrap-anywhere">Landmark: {address.landmark}</span> : null}
                <span className="text-small text-ink-muted">Delivery area: {address.zone.name}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {showForm ? (
        <div>
          <LoadFailed>
            <Suspense fallback={<LoadingState label="Loading the address form" rows={2} />}>
          <AddressForm
            zones={zones}
            initialZone={basketZone}
            focusHeading={focusForm}
            onCancel={
              list.length > 0
                ? () => {
                    moveFocus.current = "add";
                    setAdding(false);
                  }
                : undefined
            }
            onSaved={(saved) => {
              queryClient.setQueryData<Address[]>(ADDRESSES_QUERY_KEY, (old) => [saved, ...(old ?? []).filter((a) => a.id !== saved.id)]);
              setAdding(false);
              setChoice(saved.id);
              onContinue(saved);
            }}
          />
            </Suspense>
          </LoadFailed>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {missingChoice ? (
            <p id="address-missing" className="text-small font-semibold text-accent">
              Choose an address, or add a new one.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              onClick={() => {
                if (current) onContinue(current);
                else {
                  setMissingChoice(true);
                  document.querySelector<HTMLInputElement>('input[name="checkout-address"]')?.focus();
                }
              }}
            >
              Deliver to this address
            </Button>
            <Button
              ref={focusOnArrival("add")}
              size="lg"
              variant="outline"
              aria-disabled={opening || undefined}
              aria-busy={opening || undefined}
              onPointerEnter={AddressForm.preload}
              onFocus={AddressForm.preload}
              onClick={() => {
                if (opening) return;
                startOpening(() => {
                  setFocusForm(true);
                  setAdding(true);
                });
              }}
            >
              Add a new address
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

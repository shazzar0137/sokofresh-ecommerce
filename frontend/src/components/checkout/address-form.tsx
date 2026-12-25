"use client";

import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent } from "react";

import { ApiError, userMessageFor } from "@/api/errors";
import { LoadingState } from "@/components/common/states";
import { TextField } from "@/components/forms/text-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { googleMapsApiKey, googleMapsMapId } from "@/config/public-env";
import { COUNTY_LABELS, type ZoneModel } from "@/features/catalogue/mappers";
import { createAddress, type Address } from "@/features/checkout/checkout-api";
import { pinCounty } from "@/features/checkout/checkout-problem";

import type { PinPoint } from "./maps/address-picker";
import { Notice } from "./notice";

/**
 * Google's code loads only when the customer taps "Set the pin on the map" (ADR-0013;
 * D-102: the map is not part of the checkout's first view).
 */
const AddressPicker = lazy(() => import("./maps/address-picker"));

interface Fields {
  label: string;
  address_text: string;
  landmark: string;
  zone: string;
}

type FieldErrors = Partial<Record<keyof Fields | "pin" | "pin_confirmed", string>>;

export interface AddressFormProps {
  zones: readonly ZoneModel[];
  /** The basket's delivery area, if the customer chose one: the starting choice. */
  initialZone: string | null;
  onSaved: (address: Address) => void;
  onCancel?: () => void;
  /** Focus the form's heading when it appears (the customer asked for it with "Add a new address"). */
  focusHeading?: boolean;
}

/**
 * A new delivery address: the delivery area, the pin on the map (which the
 * customer confirms) and the address words for the rider. The server checks
 * the pin against the area (A-4) and decides the fee; nothing here adds up
 * money or trusts the county Google suggests.
 */
export function AddressForm({ zones, initialZone, onSaved, onCancel, focusHeading = false }: AddressFormProps) {
  const formId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusOnMount = useRef(focusHeading);
  useEffect(() => {
    if (focusOnMount.current) heading.current?.focus();
  }, []);
  const [fields, setFields] = useState<Fields>({ label: "", address_text: "", landmark: "", zone: zones.some((z) => z.slug === initialZone) ? initialZone! : "" });
  const [pin, setPin] = useState<PinPoint | null>(null);
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<{ title: string; text?: string; suggestZones?: ZoneModel[]; aboutPin?: boolean } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const mapArea = useRef<HTMLDivElement>(null);
  /** What happened to the pin, shown under the map and read out (KI-049). */
  const [pinStatus, setPinStatus] = useState<"placed" | "moved" | null>(null);
  useEffect(() => {
    if (mapOpen) mapArea.current?.focus();
  }, [mapOpen]);
  const [saving, setSaving] = useState(false);
  const zoneSelect = useRef<HTMLSelectElement>(null);
  /** The first field to fix, focused once its message is on the page (the pin's message is what takes focus). */
  const [focusField, setFocusField] = useState<{ name: string } | null>(null);
  useEffect(() => {
    if (focusField) document.getElementById(`${formId}-${focusField.name}`)?.focus();
  }, [focusField, formId]);

  if (!googleMapsApiKey) {
    return (
      <Notice tone="warning" title="Adding a new address isn’t available right now">
        <p>Our map isn’t set up yet, so we can’t place a delivery pin. Please use a saved address, or try again later.</p>
      </Notice>
    );
  }

  const set = (name: keyof Fields, value: string) => {
    setFields((f) => ({ ...f, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    if (name === "zone") setProblem(null);
  };

  const showProblem = (next: { title: string; text?: string; suggestZones?: ZoneModel[]; aboutPin?: boolean }) => {
    setProblem(next);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found: FieldErrors = {};
    if (!fields.zone) found.zone = "Choose your delivery area.";
    if (!fields.address_text.trim()) found.address_text = "Tell the rider where to come: house or building, and street.";
    if (!pin) found.pin = "Place the pin on the map where we should deliver.";
    else if (!confirmed) found.pin_confirmed = "Check the pin on the map, then tick this box.";
    setErrors(found);
    setProblem(null);
    const first = (["zone", "address_text", "pin", "pin_confirmed"] as const).find((name) => found[name]);
    if (first) {
      setFocusField({ name: first });
      return;
    }
    setSaving(true);
    try {
      const saved = await createAddress({
        label: fields.label.trim(),
        address_text: fields.address_text.trim(),
        landmark: fields.landmark.trim(),
        latitude: pin!.latitude,
        longitude: pin!.longitude,
        place_id: placeId,
        zone: fields.zone,
        pin_confirmed: true,
      });
      onSaved(saved);
    } catch (error) {
      handleError(error);
    } finally {
      setSaving(false);
    }
  }

  function handleError(error: unknown) {
    const zone = zones.find((z) => z.slug === fields.zone);
    const code = error instanceof ApiError ? error.code : null;
    if (code === "address_outside_zone") {
      const county = pinCounty(error);
      setConfirmed(false);
      if (county) {
        const nearby = zones.filter((z) => z.county === county);
        showProblem({
          title: `This pin is in ${COUNTY_LABELS[county]} County, outside ${zone?.name ?? "the area you chose"}.`,
          text: nearby.length > 0 ? "Move the pin to your address, or choose the area the pin is in:" : "Move the pin to your address, or choose another area.",
          suggestZones: nearby,
          aboutPin: true,
        });
      } else {
        showProblem({
          title: "This pin is outside the areas we deliver to.",
          text: "Move the pin to your address. We deliver in Nairobi County and parts of Kiambu, Kajiado and Machakos.",
          aboutPin: true,
        });
      }
    } else if (code === "zone_unavailable") {
      showProblem({ title: `We don’t deliver to ${zone?.name ?? "that area"} right now.`, text: "Choose another delivery area." });
    } else if (code === "geo_unavailable") {
      showProblem({ title: "We couldn’t check the pin just now.", text: "Nothing was saved. Please try again in a moment." });
    } else if (code === "address_limit") {
      showProblem({ title: "You already have 20 saved addresses.", text: "That is the most we can keep, so please choose one of your saved addresses." });
    } else if (code === "validation_error" && error instanceof ApiError) {
      const messages = error.fieldMessages();
      const next: FieldErrors = {};
      for (const name of ["label", "address_text", "landmark", "zone"] as const) if (messages[name]) next[name] = "Please check this.";
      if (messages.latitude || messages.longitude) next.pin = "Place the pin again on the map.";
      if (messages.pin_confirmed) next.pin_confirmed = "Check the pin on the map, then tick this box.";
      setErrors(next);
      showProblem({ title: "Some details need checking." });
    } else {
      showProblem({ title: "We couldn’t save the address.", text: userMessageFor(error) });
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-labelledby={`${formId}-title`} className="flex flex-col gap-5 rounded-card border-2 border-line bg-card p-3 sm:p-4 md:p-6">
      <h3 ref={heading} id={`${formId}-title`} tabIndex={-1} className="font-display text-h3 font-extrabold text-ink outline-none">
        New delivery address
      </h3>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${formId}-zone`}>Delivery area</Label>
        <select
          id={`${formId}-zone`}
          ref={zoneSelect}
          value={fields.zone}
          aria-invalid={errors.zone ? true : undefined}
          aria-describedby={errors.zone ? `${formId}-zone-error` : undefined}
          onChange={(event) => set("zone", event.target.value)}
          className="min-h-11 w-full max-w-full min-w-0 rounded-control border-2 border-border-strong bg-card px-3 text-body text-ink"
        >
          <option value="">Choose an area</option>
          {zones.map((zone) => (
            <option key={zone.slug} value={zone.slug}>
              {zone.name} ({COUNTY_LABELS[zone.county]})
            </option>
          ))}
        </select>
        {errors.zone ? (
          <p id={`${formId}-zone-error`} className="text-small font-semibold text-accent">
            {errors.zone}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        {mapOpen ? (
          // Focused when it opens, so keyboard and screen-reader users land on the map.
          <div ref={mapArea} tabIndex={-1} role="group" aria-label="Map for the delivery pin" className="outline-none">
            <Suspense fallback={<LoadingState label="Loading the map" rows={2} />}>
              <AddressPicker
                apiKey={googleMapsApiKey}
                mapId={googleMapsMapId}
                pin={pin}
                onPinChange={(next) => {
                  setPinStatus(pin ? "moved" : "placed");
                  setPin(next);
                  setConfirmed(false); // a moved pin must be checked again
                  setErrors((e) => ({ ...e, pin: undefined }));
                  // A message about where the pin was is out of date once it moves (acceptance I-4).
                  setProblem((p) => (p?.aboutPin ? null : p));
                }}
            onPlaceChosen={(place) => {
              setPlaceId(place.placeId);
                  setFields((f) => (f.address_text.trim() ? f : { ...f, address_text: place.formattedAddress.slice(0, 240) }));
                }}
              />
            </Suspense>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <p id={`${formId}-map-hint`} className="text-small text-ink-muted">
              The rider finds you by the pin. Open the map to search for your address and place it.
            </p>
            <Button type="button" variant="outline" aria-describedby={`${formId}-map-hint`} onClick={() => setMapOpen(true)}>
              Set the pin on the map
            </Button>
          </div>
        )}
        <p role="status" className="text-small font-semibold text-ink">
          {pinStatus === "placed" ? "Pin placed. Check it is where the rider should come, then tick the box below." : null}
          {pinStatus === "moved" ? "Pin moved. Check it again, then tick the box below." : null}
        </p>
        {errors.pin ? (
          <p id={`${formId}-pin`} tabIndex={-1} className="text-small font-semibold text-accent outline-none">
            {errors.pin}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="flex min-h-11 items-start gap-3 text-body text-ink">
          <input
            id={`${formId}-pin_confirmed`}
            type="checkbox"
            checked={confirmed}
            disabled={!pin}
            aria-invalid={errors.pin_confirmed ? true : undefined}
            aria-describedby={errors.pin_confirmed ? `${formId}-confirm-error` : undefined}
            onChange={(event) => {
              setConfirmed(event.target.checked);
              setErrors((e) => ({ ...e, pin_confirmed: undefined }));
            }}
            className="mt-1 size-5 shrink-0 accent-brand"
          />
          <span>The pin is where the rider should come.</span>
        </label>
        {errors.pin_confirmed ? (
          <p id={`${formId}-confirm-error`} className="text-small font-semibold text-accent">
            {errors.pin_confirmed}
          </p>
        ) : null}
      </div>

      <TextField
        id={`${formId}-address_text`}
        label="Address for the rider"
        hint="House or building, and street. For example: Green Court, Apartment 4B, Argwings Kodhek Road."
        maxLength={240}
        autoComplete="street-address"
        value={fields.address_text}
        error={errors.address_text}
        onChange={(event) => set("address_text", event.target.value)}
      />
      <TextField
        id={`${formId}-landmark`}
        label="Landmark (optional)"
        hint="Something easy to spot, such as a gate colour or a nearby shop."
        maxLength={240}
        value={fields.landmark}
        error={errors.landmark}
        onChange={(event) => set("landmark", event.target.value)}
      />
      <TextField
        id={`${formId}-label`}
        label="Name for this address (optional)"
        hint="For example Home or Office."
        maxLength={40}
        value={fields.label}
        error={errors.label}
        onChange={(event) => set("label", event.target.value)}
      />

      {problem ? (
        // Announced by the alert; focus stays on Save address, which is still there.
        <div role="alert">
          <Notice tone="warning" title={problem.title}>
            {problem.text ? <p>{problem.text}</p> : null}
            {problem.suggestZones && problem.suggestZones.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-2">
                {problem.suggestZones.map((zone) => (
                  <Button
                    key={zone.slug}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      set("zone", zone.slug); // removes this message, so move focus to the changed field
                      zoneSelect.current?.focus();
                    }}
                  >
                    Use {zone.name}
                  </Button>
                ))}
              </div>
            ) : null}
          </Notice>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg" aria-disabled={saving || undefined}>
          {saving ? "Saving…" : "Save address"}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" size="lg" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

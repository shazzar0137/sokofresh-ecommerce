import { ApiError, userMessageFor } from "@/api/errors";
import { COUNTY_LABELS, type ZoneModel } from "@/features/catalogue/mappers";
import { pinCounty } from "@/features/checkout/checkout-problem";

export type AddressFieldErrors = Partial<Record<"label" | "address_text" | "landmark" | "zone" | "pin" | "pin_confirmed", string>>;

export interface AddressProblem {
  title: string;
  text?: string;
  suggestZones?: ZoneModel[];
  /** About where the pin is: out of date once the pin moves. */
  aboutPin?: boolean;
}

/**
 * What to tell the customer when saving a new address fails. Loaded only when
 * that happens, so the wording is not part of the checkout's first view (D-102).
 */
export function describeAddressError(
  error: unknown,
  zones: readonly ZoneModel[],
  chosenZone: string,
): { problem: AddressProblem; fieldErrors?: AddressFieldErrors; unconfirmPin?: boolean } {
  const zone = zones.find((z) => z.slug === chosenZone);
  const code = error instanceof ApiError ? error.code : null;
  if (code === "address_outside_zone") {
    const county = pinCounty(error);
    if (county) {
      const nearby = zones.filter((z) => z.county === county);
      return {
        unconfirmPin: true,
        problem: {
          title: `This pin is in ${COUNTY_LABELS[county]} County, outside ${zone?.name ?? "the area you chose"}.`,
          text: nearby.length > 0 ? "Move the pin to your address, or choose the area the pin is in:" : "Move the pin to your address, or choose another area.",
          suggestZones: nearby,
          aboutPin: true,
        },
      };
    }
    return {
      unconfirmPin: true,
      problem: {
        title: "This pin is outside the areas we deliver to.",
        text: "Move the pin to your address. We deliver in Nairobi County and parts of Kiambu, Kajiado and Machakos.",
        aboutPin: true,
      },
    };
  }
  if (code === "zone_unavailable") return { problem: { title: `We don’t deliver to ${zone?.name ?? "that area"} right now.`, text: "Choose another delivery area." } };
  if (code === "geo_unavailable") return { problem: { title: "We couldn’t check the pin just now.", text: "Nothing was saved. Please try again in a moment." } };
  if (code === "address_limit") {
    return { problem: { title: "You already have 20 saved addresses.", text: "That is the most we can keep, so please choose one of your saved addresses." } };
  }
  if (code === "validation_error" && error instanceof ApiError) {
    const messages = error.fieldMessages();
    const fieldErrors: AddressFieldErrors = {};
    for (const name of ["label", "address_text", "landmark", "zone"] as const) if (messages[name]) fieldErrors[name] = "Please check this.";
    if (messages.latitude || messages.longitude) fieldErrors.pin = "Place the pin again on the map.";
    if (messages.pin_confirmed) fieldErrors.pin_confirmed = "Check the pin on the map, then tick this box.";
    return { problem: { title: "Some details need checking." }, fieldErrors };
  }
  return { problem: { title: "We couldn’t save the address.", text: userMessageFor(error) } };
}

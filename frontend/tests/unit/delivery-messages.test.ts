import { describe, expect, it } from "vitest";

import { mapStoreSettings, mapZones } from "@/features/catalogue/mappers";
import { announcementsFor } from "@/features/catalogue/store-messages";
import { deliveryEstimate, deliveryFee, zoneMatches } from "@/features/delivery/delivery-messages";
import { deliveryZones, storeSettings } from "@/mocks/fixtures/catalogue";

const [kilimani, ruaka, kitengela] = mapZones(deliveryZones);
/** formatKES uses a no-break space ("KES\u00a01,500") so the amount never wraps away from "KES". */
const plain = (s: string | null) => s?.replace(/\u00a0/g, " ") ?? null;

describe("deliveryEstimate (A-12: no single-number promise)", () => {
  it("gives a fast zone the backend's range", () => {
    expect(deliveryEstimate(kilimani!).headline).toBe("Usually arrives 45–75 minutes after you order");
  });
  it("handles an equal range", () => {
    expect(deliveryEstimate({ ...kilimani!, eta: { min: 60, max: 60 } }).headline).toBe("Usually arrives about 60 minutes after you order");
  });
  it("never shows minutes for a slot zone", () => {
    const e = deliveryEstimate(ruaka!);
    expect(e.headline).toBe("Delivered in time slots");
    expect(`${e.headline} ${e.detail}`).not.toMatch(/minute/);
  });
  it("never shows minutes for a slot zone, even if an ETA slipped through (QA-5)", () => {
    const e = deliveryEstimate({ ...ruaka!, eta: { min: 30, max: 60 } });
    expect(`${e.headline} ${e.detail}`).not.toMatch(/\d|minute/);
  });
  it("falls back to wording without minutes when a fast zone has no ETA", () => {
    expect(deliveryEstimate({ ...kilimani!, eta: null }).headline).not.toMatch(/\d/);
  });
});

describe("deliveryFee", () => {
  it.each([
    [kilimani, "Delivery KES 150, free over KES 1,500"],
    [ruaka, "Delivery KES 250"],
    [kitengela, "Free delivery"],
  ])("%#", (zone, expected) => {
    expect(plain(deliveryFee(zone!))).toBe(expected);
  });
  it("says nothing when the fee is unknown", () => {
    expect(deliveryFee({ ...kilimani!, fee: null })).toBeNull();
  });
});

describe("zoneMatches", () => {
  it("matches name, coverage and county, ignoring case and accents", () => {
    expect(zoneMatches(kilimani!, "Nairobi", "KILE")).toBe(true);
    expect(zoneMatches(kilimani!, "Nairobi", "nairobi")).toBe(true);
    expect(zoneMatches(ruaka!, "Kiambu", "bánana")).toBe(true);
    expect(zoneMatches(ruaka!, "Kiambu", "westlands")).toBe(false);
    expect(zoneMatches(ruaka!, "Kiambu", "   ")).toBe(true);
  });
});

describe("announcementsFor (A-5: from settings only)", () => {
  const info = mapStoreSettings(storeSettings);
  it("shows the threshold and pay-on-delivery", () => {
    expect(announcementsFor(info).map(plain)).toEqual(["Free delivery over KES 1,500", "Pay on delivery with M-Pesa"]);
  });
  it("follows the payment switch", () => {
    expect(announcementsFor({ ...info, allowPayOnDelivery: false }).map(plain)).toEqual(["Free delivery over KES 1,500", "Pay with M-Pesa"]);
    expect(announcementsFor({ ...info, allowPayOnDelivery: false, allowPayNow: false, freeDeliveryThreshold: null })).toEqual([]);
  });
});

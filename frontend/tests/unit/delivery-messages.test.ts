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
    [kilimani, "Delivery KES 150, free from KES 1,500"],
    [ruaka, "Delivery KES 250, free from KES 1,500"],
    [kitengela, "Free delivery"],
    [{ ...ruaka!, freeDeliveryThreshold: null }, "Delivery KES 250"],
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

describe("announcementsFor (A-5: from settings; ARC-2: only a threshold every paid zone uses)", () => {
  const info = mapStoreSettings(storeSettings);
  const zones = mapZones(deliveryZones);
  it("shows the threshold and pay-on-delivery", () => {
    expect(announcementsFor(info, zones).map(plain)).toEqual(["Free delivery from KES 1,500", "Pay on delivery with M-Pesa"]);
  });
  it("follows the payment switch", () => {
    expect(announcementsFor({ ...info, allowPayOnDelivery: false }, zones).map(plain)).toEqual(["Free delivery from KES 1,500", "Pay with M-Pesa"]);
    expect(announcementsFor({ ...info, allowPayOnDelivery: false, allowPayNow: false, freeDeliveryThreshold: null }, zones)).toEqual([]);
  });
  it("does not promise the store threshold when a paid zone has its own", () => {
    const own = zones.map((zone) => (zone.slug === "ruaka" ? { ...zone, freeDeliveryThreshold: 5000 } : zone));
    expect(announcementsFor(info, own).map(plain)).toEqual(["Pay on delivery with M-Pesa"]);
    const none = zones.map((zone) => (zone.slug === "ruaka" ? { ...zone, freeDeliveryThreshold: null } : zone));
    expect(announcementsFor(info, none).map(plain)).toEqual(["Pay on delivery with M-Pesa"]);
  });
  it("ignores always-free zones and promises nothing without the zone list", () => {
    const withFree = zones.map((zone) => (zone.fee === 0 ? { ...zone, freeDeliveryThreshold: null } : zone));
    expect(announcementsFor(info, withFree).map(plain)[0]).toBe("Free delivery from KES 1,500");
    expect(announcementsFor(info, null).map(plain)).toEqual(["Pay on delivery with M-Pesa"]);
  });
});

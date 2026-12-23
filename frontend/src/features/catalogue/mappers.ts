import type { components } from "@/api/schema";
import { isAllowedImageUrl } from "@/config/media-origins";
import { TILE_TONES, type TileTone } from "@/features/catalogue/tile-tones";

/**
 * The catalogue mapper (pending item from Phase 3, CONTRACTS.md F-10..F-19):
 * turns API responses (generated contract types, never hand-written copies)
 * into the small view models the components render.
 *
 * Rules:
 * - Prices, discounts, savings and stock are the backend's values (FE-09,
 *   F-11). Nothing is recalculated here; values are only checked.
 * - Data that would mislead is dropped, not "fixed": a product or kit with an
 *   invalid price is left out of the list; an old price that is not higher
 *   than the price, or a discount that is out of range, is not shown.
 * - Optional text is `null` in the API (F-12); empty strings are treated the same.
 */

type ProductSummary = components["schemas"]["ProductSummary"];
type ProductDetail = components["schemas"]["ProductDetail"];
type MealKit = components["schemas"]["MealKit"];
type DeliveryZone = components["schemas"]["DeliveryZone"];
type StoreSettings = components["schemas"]["StoreSettings"];
type Category = components["schemas"]["Category"];
type ApiImage = components["schemas"]["Image"];
export type StockStatus = components["schemas"]["StockStatusEnum"];

export interface ImageModel {
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
}

export interface StockModel {
  status: StockStatus;
  /** Only for "low": how many are left, when the backend says (F-10). */
  quantityLeft: number | null;
}

export interface ProductCardModel {
  slug: string;
  name: string;
  /** Swahili name, when the backend has one that differs from `name`. */
  localName: string | null;
  origin: string | null;
  unit: string;
  price: number;
  wasPrice: number | null;
  discountPercent: number | null;
  stock: StockModel;
  tone: TileTone;
  image: ImageModel | null;
  categorySlug: string;
  isDemo: boolean;
}

export interface SourceModel {
  name: string;
  /** "farm" or "supplier", as the API says. */
  kind: string;
  location: string | null;
  story: string | null;
}

/** The product page (D-084): the card model plus the description, more photos and the farm. */
export interface ProductDetailModel extends ProductCardModel {
  description: string | null;
  /** Further photos, after the main one (duplicates of it and refused addresses left out). */
  moreImages: ImageModel[];
  categoryName: string | null;
  source: SourceModel | null;
}

export interface MealKitItemModel {
  slug: string;
  name: string;
  localName: string | null;
  quantity: number;
  isAvailable: boolean;
}

export interface MealKitModel {
  slug: string;
  name: string;
  localName: string | null;
  description: string | null;
  price: number;
  /** Separate-items total and saving, only when the backend reports a real saving (F-11). */
  separateTotal: number | null;
  saving: number | null;
  isAvailable: boolean;
  items: MealKitItemModel[];
  image: ImageModel | null;
  isDemo: boolean;
}

export interface ZoneModel {
  slug: string;
  name: string;
  county: DeliveryZone["county"];
  coverage: string | null;
  mode: DeliveryZone["mode"];
  fee: number | null;
  freeDeliveryThreshold: number | null;
  eta: { min: number; max: number } | null;
  isDemo: boolean;
}

export interface CategoryModel {
  slug: string;
  name: string;
  localName: string;
}

export interface StoreInfo {
  storeName: string;
  tagline: string | null;
  supportPhone: string | null;
  whatsappPhone: string | null;
  supportEmail: string | null;
  openingHours: string | null;
  announcement: string | null;
  heroHeading: string | null;
  heroSubheading: string | null;
  freeDeliveryThreshold: number | null;
  allowPayNow: boolean;
  allowPayOnDelivery: boolean;
  /** How long a pay-now order holds stock while waiting for payment (C-10, A-1: 10–120, default 30). */
  paymentHoldMinutes: number;
}

/** Whole, non-negative shillings (integer KES, ADR-0003). */
export function isWholeKes(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveKes(value: unknown): value is number {
  return isWholeKes(value) && value > 0;
}

/** Trimmed text, or null for null/empty (F-12). */
export function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function localNameFor(english: string, swahili: string | null | undefined): string | null {
  const sw = text(swahili);
  if (!sw || sw.toLocaleLowerCase() === english.toLocaleLowerCase()) return null;
  return sw;
}

export function isTileTone(value: unknown): value is TileTone {
  return typeof value === "string" && Object.hasOwn(TILE_TONES, value);
}

/** Default tile colour per category when the backend has none (F-13). */
const CATEGORY_TONES: Record<string, TileTone> = {
  mboga: "green",
  matunda: "mango",
  unga: "maize",
  "maziwa-mayai": "sky",
  "nyama-samaki": "peach",
  vinywaji: "mint",
};

/**
 * An image from the API, or null. A photo from an address outside the media
 * allow-list is dropped (no broken or foreign image) and reported through
 * `onRefused`, so the drop is logged (integration review INT-3).
 */
export function mapImage(image: ApiImage | null | undefined, allowedOrigins: readonly string[], onRefused?: () => void): ImageModel | null {
  if (!image) return null;
  if (typeof image.url !== "string" || !isAllowedImageUrl(image.url, allowedOrigins)) {
    onRefused?.();
    return null;
  }
  const size = (n: number | null) => (typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null);
  return { url: image.url, alt: text(image.alt_text) ?? "", width: size(image.width), height: size(image.height) };
}

export function mapStock(stock: ProductSummary["stock"] | null | undefined): StockModel {
  switch (stock?.status) {
    case "in_stock":
      return { status: "in_stock", quantityLeft: null };
    case "low": {
      const n = stock.quantity_left;
      return { status: "low", quantityLeft: typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null };
    }
    default:
      // "out_of_stock" or anything unexpected: never let someone add an item we can't confirm.
      return { status: "out_of_stock", quantityLeft: null };
  }
}

export interface MapOptions {
  allowedImageOrigins: readonly string[];
  /** Called for each item left out, so the server log shows why (no customer data involved). */
  onDrop?: (kind: "product" | "meal-kit" | "delivery-zone", slug: string, reason: string) => void;
}

export function mapProduct(product: ProductSummary, options: MapOptions): ProductCardModel | null {
  const name = text(product.name_en);
  if (!name) {
    options.onDrop?.("product", product.slug, "missing name");
    return null;
  }
  if (!isPositiveKes(product.price_kes)) {
    options.onDrop?.("product", product.slug, "invalid price");
    return null;
  }
  const hasWasPrice = isWholeKes(product.compare_at_price_kes) && product.compare_at_price_kes > product.price_kes;
  const discount = product.discount_percent;
  const hasDiscount = hasWasPrice && typeof discount === "number" && Number.isSafeInteger(discount) && discount >= 1 && discount <= 99;
  const categorySlug = product.category?.slug ?? "";
  return {
    slug: product.slug,
    name,
    localName: localNameFor(name, product.name_sw),
    origin: text(product.origin_label),
    unit: text(product.unit_label) ?? "",
    price: product.price_kes,
    wasPrice: hasWasPrice ? product.compare_at_price_kes : null,
    discountPercent: hasDiscount ? discount : null,
    stock: mapStock(product.stock),
    tone: isTileTone(product.tile_tone) ? product.tile_tone : (CATEGORY_TONES[categorySlug] ?? "rice"),
    image: mapImage(product.image, options.allowedImageOrigins, () => options.onDrop?.("product", product.slug, "image address not allowed: photo not shown")),
    categorySlug,
    isDemo: product.is_demo === true,
  };
}

/** The page's model, with the same checks as a card (an invalid price means no model). */
export function mapProductDetail(product: ProductDetail, options: MapOptions): ProductDetailModel | null {
  const card = mapProduct(product, options);
  if (!card) return null;
  const moreImages = (product.images ?? []).flatMap((image) => {
    const model = mapImage(image, options.allowedImageOrigins);
    return model && model.url !== card.image?.url ? [model] : [];
  });
  const sourceName = text(product.source?.name);
  return {
    ...card,
    description: text(product.description_en),
    moreImages: moreImages.slice(0, 4),
    categoryName: text(product.category?.name_en),
    source:
      product.source && sourceName
        ? {
            name: sourceName,
            kind: product.source.kind,
            location: [text(product.source.location), text(product.source.county)].filter(Boolean).join(", ") || null,
            story: text(product.source.story),
          }
        : null,
  };
}

export function mapProducts(products: readonly ProductSummary[], options: MapOptions): ProductCardModel[] {
  return products.flatMap((p) => {
    const model = mapProduct(p, options);
    return model ? [model] : [];
  });
}

export function mapMealKit(kit: MealKit, options: MapOptions): MealKitModel | null {
  const name = text(kit.name_en);
  if (!name || !isPositiveKes(kit.price_kes)) {
    options.onDrop?.("meal-kit", kit.slug, name ? "invalid price" : "missing name");
    return null;
  }
  const hasSaving =
    isPositiveKes(kit.saving_kes) && isWholeKes(kit.separate_total_kes) && kit.separate_total_kes > kit.price_kes;
  const rawItems = kit.items ?? [];
  const items = rawItems.flatMap((item) => {
    const itemName = text(item.product?.name_en);
    if (!itemName) return [];
    return [
      {
        slug: item.product.slug,
        name: itemName,
        localName: localNameFor(itemName, item.product.name_sw),
        quantity: item.quantity,
        isAvailable: item.is_available === true,
      },
    ];
  });
  // An item we cannot show, or a quantity we cannot trust, means the kit's
  // contents are unclear: it stays visible but cannot be added (review ARC-4).
  const contentsValid =
    items.length > 0 && items.length === rawItems.length && items.every((i) => Number.isSafeInteger(i.quantity) && i.quantity > 0);
  if (!contentsValid) options.onDrop?.("meal-kit", kit.slug, "unclear contents: kit marked unavailable");
  return {
    slug: kit.slug,
    name,
    localName: localNameFor(name, kit.name_sw),
    description: text(kit.description_en),
    price: kit.price_kes,
    separateTotal: hasSaving ? kit.separate_total_kes : null,
    saving: hasSaving ? kit.saving_kes : null,
    // A kit is only offered when the backend says every item is available (F-19)
    // and its contents are clear.
    isAvailable: contentsValid && kit.is_available === true && items.every((i) => i.isAvailable),
    items: items.map((i) => ({ ...i, quantity: Number.isSafeInteger(i.quantity) && i.quantity > 0 ? i.quantity : 1 })),
    image: mapImage(kit.image, options.allowedImageOrigins, () => options.onDrop?.("meal-kit", kit.slug, "image address not allowed: photo not shown")),
    isDemo: kit.is_demo === true,
  };
}

export function mapMealKits(kits: readonly MealKit[], options: MapOptions): MealKitModel[] {
  return kits.flatMap((k) => {
    const model = mapMealKit(k, options);
    return model ? [model] : [];
  });
}

export function mapZone(zone: DeliveryZone): ZoneModel | null {
  // An unknown delivery mode could make us promise the wrong kind of delivery: drop the zone.
  if (zone.mode !== "fast" && zone.mode !== "slots") return null;
  if (!Object.hasOwn(COUNTY_LABELS, zone.county) || !zone.slug) return null;
  const min = zone.eta_min_minutes;
  const max = zone.eta_max_minutes;
  const validEta =
    typeof min === "number" && typeof max === "number" && Number.isSafeInteger(min) && Number.isSafeInteger(max) && min > 0 && max >= min;
  return {
    slug: zone.slug,
    name: text(zone.name) ?? zone.slug,
    county: zone.county,
    coverage: text(zone.coverage_description),
    mode: zone.mode,
    fee: isWholeKes(zone.fee_kes) ? zone.fee_kes : null,
    freeDeliveryThreshold: isPositiveKes(zone.free_delivery_threshold_kes) ? zone.free_delivery_threshold_kes : null,
    // Fast zones only: a slot zone never shows minutes (A-12).
    eta: zone.mode === "fast" && validEta ? { min, max } : null,
    isDemo: zone.is_demo === true,
  };
}

export function mapZones(zones: readonly DeliveryZone[], options: Pick<MapOptions, "onDrop"> = {}): ZoneModel[] {
  return zones.flatMap((zone) => {
    const model = mapZone(zone);
    if (!model) options.onDrop?.("delivery-zone", zone.slug, "unknown mode or county");
    return model ? [model] : [];
  });
}

export function mapCategory(category: Category): CategoryModel | null {
  const name = text(category.name_en);
  if (!name || !category.slug) return null;
  return { slug: category.slug, name, localName: text(category.name_sw) ?? name };
}

export function mapStoreSettings(settings: StoreSettings): StoreInfo {
  return {
    storeName: text(settings.store_name) ?? "SokoFresh",
    tagline: text(settings.tagline),
    supportPhone: text(settings.support_phone),
    whatsappPhone: text(settings.whatsapp_phone),
    supportEmail: text(settings.support_email),
    openingHours: text(settings.opening_hours),
    announcement: text(settings.announcement),
    heroHeading: text(settings.hero_heading),
    heroSubheading: text(settings.hero_subheading),
    freeDeliveryThreshold: isPositiveKes(settings.free_delivery_threshold_kes) ? settings.free_delivery_threshold_kes : null,
    allowPayNow: settings.allow_pay_now === true,
    allowPayOnDelivery: settings.allow_pay_on_delivery === true,
    paymentHoldMinutes:
      Number.isSafeInteger(settings.payment_hold_minutes) && settings.payment_hold_minutes >= 10 && settings.payment_hold_minutes <= 120 ? settings.payment_hold_minutes : 30,
  };
}

export const COUNTY_LABELS: Record<ZoneModel["county"], string> = {
  nairobi: "Nairobi",
  kiambu: "Kiambu",
  kajiado: "Kajiado",
  machakos: "Machakos",
};

import { describe, expect, it, vi } from "vitest";

import type { components } from "@/api/schema";
import { mapProductDetail } from "@/features/catalogue/mappers";
import { productDetail } from "@/mocks/fixtures/catalogue";

type Detail = components["schemas"]["ProductDetail"];
const ORIGINS = ["https://media.example.test"];
const options = { allowedImageOrigins: ORIGINS };
const image = (url: string) => ({ url, alt_text: "Photo", width: 800, height: 800 });

function detail(overrides: Partial<Detail>): Detail {
  return { ...productDetail("sukuma-wiki")!, ...overrides } as Detail;
}

describe("mapProductDetail (product page, D-084)", () => {
  it("keeps the card fields and adds description, farm and category", () => {
    const model = mapProductDetail(detail({}), options)!;
    expect(model.name).toBe("Sukuma wiki bunch");
    expect(model.price).toBe(30);
    expect(model.description).toMatch(/collard greens/);
    expect(model.categoryName).toBe("Vegetables");
    expect(model.source).toEqual({ name: "Kinangop Greens", kind: "farm", location: "Njabini, Nyandarua", story: expect.stringMatching(/family farm/) });
  });

  it("an invalid price means no page model, like a card (nothing misleading shown)", () => {
    const onDrop = vi.fn();
    expect(mapProductDetail(detail({ price_kes: 0 }), { ...options, onDrop })).toBeNull();
    expect(onDrop).toHaveBeenCalledWith("product", "sukuma-wiki", "invalid price");
  });

  it("more photos: the main one, refused origins and duplicates left out; at most 4", () => {
    const main = image("https://media.example.test/main.jpg");
    const others = [1, 2, 3, 4, 5].map((n) => image(`https://media.example.test/${n}.jpg`));
    const model = mapProductDetail(
      detail({ image: main, images: [main, image("https://evil.example/x.jpg"), ...others] }),
      options,
    )!;
    expect(model.moreImages.map((i) => i.url)).toEqual(others.slice(0, 4).map((i) => i.url));
  });

  it("no source, or a source without a name, shows no farm section; empty text counts as none", () => {
    expect(mapProductDetail(detail({ source: null }), options)!.source).toBeNull();
    expect(mapProductDetail(detail({ source: { slug: "x", name: " ", kind: "supplier", location: null, county: null, story: null } }), options)!.source).toBeNull();
    const model = mapProductDetail(detail({ description_en: "  ", source: { slug: "x", name: "Mama Njeri", kind: "supplier", location: "", county: null, story: null } }), options)!;
    expect(model.description).toBeNull();
    expect(model.source).toEqual({ name: "Mama Njeri", kind: "supplier", location: null, story: null });
  });
});

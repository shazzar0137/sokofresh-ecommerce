import { describe, expect, it } from "vitest";

import { cleanSearchText, parseShopParams, shopHref } from "@/features/catalogue/shop-params";

describe("parseShopParams (address = state, F-16/F-17)", () => {
  it("defaults", () => {
    expect(parseShopParams({})).toEqual({ q: null, typed: null, queryTooShort: false, category: null, ordering: "featured", page: 1 });
  });

  it("reads a full address", () => {
    expect(parseShopParams({ q: "  sukuma  ", category: "mboga", ordering: "-price", page: "3" })).toEqual({
      q: "sukuma",
      typed: "sukuma",
      queryTooShort: false,
      category: "mboga",
      ordering: "-price",
      page: 3,
    });
  });

  it("does not search with one character, but remembers it (shown back in the box)", () => {
    expect(parseShopParams({ q: "x" })).toMatchObject({ q: null, typed: "x", queryTooShort: true });
  });

  it("counts characters, not UTF-16 units (Swahili and emoji input)", () => {
    expect(parseShopParams({ q: "🍅" })).toMatchObject({ q: null, queryTooShort: true });
    expect(parseShopParams({ q: "🍅🍅" }).q).toBe("🍅🍅");
  });

  it("limits the term to 100 characters and strips control characters (the API rejects NUL)", () => {
    expect(parseShopParams({ q: "a".repeat(300) }).q).toHaveLength(100);
    expect(cleanSearchText("suku\u0000ma\nwiki\t ")).toBe("suku ma wiki");
    expect(cleanSearchText("\u0000\u0001")).toBeNull();
  });

  it("takes the first value of a repeated parameter", () => {
    expect(parseShopParams({ q: ["mangoes", "unga"], category: ["matunda", "x"] })).toMatchObject({ q: "mangoes", category: "matunda" });
  });

  it.each([
    ["Mboga", "mboga"],
    ["maziwa-mayai", "maziwa-mayai"],
    ["../etc", null],
    ["mboga mboga", null],
    ["-bad-", null],
    ["x".repeat(81), null], // longer than the backend slug (80)
    ["<script>", null],
  ])("category %j → %j", (raw, expected) => {
    expect(parseShopParams({ category: raw }).category).toBe(expected);
  });

  it.each([
    ["price", "price"],
    ["name", "name"],
    ["random", "featured"],
    ["", "featured"],
  ])("ordering %j → %j", (raw, expected) => {
    expect(parseShopParams({ ordering: raw }).ordering).toBe(expected);
  });

  it.each([
    ["2", 2],
    ["0", 1],
    ["-1", 1],
    ["1.5", 1],
    ["abc", 1],
    ["99999", 1],
    ["9999", 9999],
  ])("page %j → %j", (raw, expected) => {
    expect(parseShopParams({ page: raw }).page).toBe(expected);
  });
});

describe("shopHref", () => {
  const state = parseShopParams({ q: "sukuma", category: "mboga", ordering: "price", page: "2" });

  it("keeps the current state and leaves defaults out", () => {
    expect(shopHref(state)).toBe("/shop?q=sukuma&category=mboga&ordering=price&page=2");
    expect(shopHref(parseShopParams({}))).toBe("/shop");
  });

  it("goes back to page 1 when a filter, search or sort changes", () => {
    expect(shopHref(state, { category: "matunda" })).toBe("/shop?q=sukuma&category=matunda&ordering=price");
    expect(shopHref(state, { ordering: "featured" })).toBe("/shop?q=sukuma&category=mboga");
    expect(shopHref(state, { q: null, category: null })).toBe("/shop?ordering=price");
  });

  it("moves between pages", () => {
    expect(shopHref(state, { page: 3 })).toBe("/shop?q=sukuma&category=mboga&ordering=price&page=3");
    expect(shopHref(state, { page: 1 })).toBe("/shop?q=sukuma&category=mboga&ordering=price");
  });

  it("encodes search terms safely", () => {
    expect(shopHref(parseShopParams({}), { q: "maziwa & mayai?#" })).toBe("/shop?q=maziwa+%26+mayai%3F%23");
  });
});

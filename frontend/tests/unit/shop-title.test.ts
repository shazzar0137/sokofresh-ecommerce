import { describe, expect, it } from "vitest";

import { shopTitle } from "@/features/catalogue/shop-title";

describe("shopTitle (announced on navigation, A11Y-1)", () => {
  it.each([
    [{}, "Shop"],
    [{ q: "sukuma" }, "Search: “sukuma”"],
    [{ category: "matunda" }, "Matunda"],
    [{ q: "ma", category: "matunda", page: "2" }, "Search: “ma” in Matunda, page 2"],
    [{ category: "spaceships" }, "Shop"],
    [{ q: "x" }, "Shop"],
  ])("%j → %j", async (params, expected) => {
    expect(await shopTitle(params)).toBe(expected);
  });
});

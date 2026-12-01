// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  ORDERINGS,
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
  SHOP_PAGE_SIZE,
  SLUG_MAX_LENGTH,
  cleanSearchText,
  parseShopParams,
} from "@/features/catalogue/shop-params";

import { spec } from "../support/openapi-validate";

/**
 * The shop page copies the backend's query rules so it never sends a request
 * the API would reject (CONTRACTS.md F-16, F-17). The copy had drifted: the
 * frontend allowed category slugs up to 50 characters, the backend 80, so a
 * valid long category silently showed every product (integration review
 * ARC-6 / API-3 / PERF-3). This compares each copied rule with
 * shared/contracts/openapi.yaml, so the next drift fails here.
 */
type Param = { name: string; schema: Record<string, unknown> };
const operation = (spec.paths["/api/v1/products"] as unknown as { get: { parameters: Param[] } }).get;
const param = (name: string) => operation.parameters.find((p) => p.name === name)!.schema;
const nonEmpty = (schema: Record<string, unknown>) =>
  ((schema.oneOf as Record<string, unknown>[] | undefined) ?? [schema]).find((s) => s.maxLength !== 0)!;

describe("shop query rules match the contract", () => {
  it("search length", () => {
    expect(nonEmpty(param("q")).minLength).toBe(SEARCH_MIN_LENGTH);
    expect(nonEmpty(param("q")).maxLength).toBe(SEARCH_MAX_LENGTH);
  });

  it("category slug length", () => {
    expect(nonEmpty(param("category")).maxLength).toBe(SLUG_MAX_LENGTH);
  });

  it("orderings", () => {
    expect((param("ordering").enum as string[]).filter((value) => value !== "")).toEqual([...ORDERINGS]);
  });

  it("page size", () => {
    expect(SHOP_PAGE_SIZE).toBeLessThanOrEqual(param("page_size").maximum as number);
  });

  it("a category slug as long as the backend allows is kept", () => {
    const longest = `${"mboga-za-kienyeji-".repeat(4)}abcdefgh`.slice(0, SLUG_MAX_LENGTH).replace(/-$/, "x");
    expect(longest.length).toBe(SLUG_MAX_LENGTH);
    expect(parseShopParams({ category: longest }).category).toBe(longest);
    expect(parseShopParams({ category: `${longest}x` }).category).toBeNull();
  });
});

describe("cleanSearchText (FSEC-2)", () => {
  it("removes bidirectional-text controls that could spoof the title", () => {
    expect(cleanSearchText("‮evil")).toBe("evil");
    expect(cleanSearchText("sukuma⁦ wiki⁩‏")).toBe("sukuma wiki");
  });
});

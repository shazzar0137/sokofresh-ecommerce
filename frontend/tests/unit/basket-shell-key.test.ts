import { describe, expect, it } from "vitest";

import { BASKET_QUERY_KEY } from "@/features/cart/basket-query";
import { SHELL_BASKET_KEY } from "@/features/cart/live-basket-button";

describe("basket shell", () => {
  it("watches the same cache key as the basket query (D-108)", () => {
    expect(SHELL_BASKET_KEY).toEqual(BASKET_QUERY_KEY);
  });
});

/**
 * The mock store's sign-in merge must follow the backend's merge_guest_basket
 * exactly (integration review §16 X-2; backend Stage B R-1, re-review SB-1):
 *   1. sold out in the shop (no stock at all) → a shared line keeps the larger
 *      quantity; a guest-only line moves at its own quantity (shown unavailable);
 *   2. in stock, but the account's other lines use all of it → a shared line
 *      keeps the account's quantity (never raised); a guest-only line is not
 *      moved and is listed in items_not_merged;
 *   3. otherwise min(total, 99, what is left), a guest-only line capped at
 *      what is left; quantity_capped counts only lines that were lowered.
 * Stock is set after the lines are added, as when stock falls between visits.
 */
import { describe, expect, it } from "vitest";
import { deliveryZones, mealKits, products } from "@/mocks/fixtures/catalogue";
import { createMockStore, MOCK_SMS_CODE } from "@/mocks/fixtures/store";

const PHONE = "+254700000123";

type Line = { product?: { slug: string } | null; meal_kit?: { slug: string } | null; quantity: number };
type Body = {
  lines: Line[];
  warnings: { code: string; [key: string]: unknown }[];
};

function setUp() {
  const store = createMockStore({ products, mealKits, deliveryZones });
  const signIn = (sid: string) => {
    expect(store.requestCode(sid, { phone: PHONE }, "ok").status).toBe(401);
    expect(store.confirmCode(sid, { code: MOCK_SMS_CODE }).status).toBe(200);
  };
  const add = (sid: string, kind: "product" | "meal_kit", slug: string, quantity: number) => {
    expect(store.addLine(sid, { [kind]: slug, quantity }).status).toBe(200);
  };
  /** The first read after sign-in: the merge note is shown once, as by the backend. */
  const read = (sid: string) => {
    const body = store.getBasket(sid).body as Body;
    return {
      quantities: Object.fromEntries(body.lines.map((l) => [l.product?.slug ?? l.meal_kit?.slug, l.quantity])),
      note: body.warnings.find((w) => w.code === "basket_merged"),
    };
  };
  return { store, signIn, add, read };
}

describe("mock store merge = backend merge_guest_basket (X-2)", () => {
  it("shared product with enough stock: quantities are added, nothing capped", () => {
    const { signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 2);
    add("guest", "product", "sukuma-wiki", 3);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 5 });
    expect(note).toMatchObject({ lines_combined: 1, lines_added: 0, quantity_capped: 0, lines_not_merged: 0 });
  });

  it("shared product, stock short: capped at what is left", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 2);
    add("guest", "product", "sukuma-wiki", 3);
    store.setStock("sukuma-wiki", 4);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 4 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1 });
  });

  it("several saved lines use all the stock: the shared line keeps the account's quantity, never raised", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 2);
    add("saved", "meal_kit", "ugali-na-sukuma", 1); // the kit uses 3 sukuma
    add("guest", "product", "sukuma-wiki", 3);
    store.setStock("sukuma-wiki", 3); // the kit uses all of it
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 2, "ugali-na-sukuma": 1 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1, lines_not_merged: 0 });
  });

  it("a kit whose part the saved product lines use up keeps the account's quantity", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 3);
    add("saved", "meal_kit", "ugali-na-sukuma", 1);
    add("guest", "meal_kit", "ugali-na-sukuma", 2);
    store.setStock("sukuma-wiki", 3); // the saved sukuma line uses every bunch
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 3, "ugali-na-sukuma": 1 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1 });
  });

  it("shared kit with some stock left: capped by its scarcest part", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "meal_kit", "ugali-na-sukuma", 1);
    add("guest", "meal_kit", "ugali-na-sukuma", 2);
    store.setStock("sukuma-wiki", 6); // 3 per kit → 2 kits
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "ugali-na-sukuma": 2 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1 });
  });

  it("guest-only product whose stock the saved kit uses: not moved, listed by name", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "meal_kit", "ugali-na-sukuma", 1);
    add("guest", "product", "sukuma-wiki", 2);
    store.setStock("sukuma-wiki", 3);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "ugali-na-sukuma": 1 });
    expect(note).toMatchObject({
      lines_added: 0,
      lines_not_merged: 1,
      quantity_capped: 0,
      items_not_merged: [{ kind: "product", slug: "sukuma-wiki", name_en: "Sukuma wiki bunch" }],
    });
  });

  it("guest-only kit: moved and capped at what its parts allow", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 1);
    add("guest", "meal_kit", "ugali-na-sukuma", 3);
    store.setStock("sukuma-wiki", 7); // 7 − 1 saved = 6 → 2 kits
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 1, "ugali-na-sukuma": 2 });
    expect(note).toMatchObject({ lines_added: 1, quantity_capped: 1, lines_not_merged: 0 });
  });

  it("guest-only product with stock: moved at its own quantity", () => {
    const { signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 1);
    add("guest", "product", "fresh-milk-1l", 2);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 1, "fresh-milk-1l": 2 });
    expect(note).toMatchObject({ lines_added: 1, quantity_capped: 0 });
  });

  it("truly sold out, shared: the larger quantity is kept (shown, not counted)", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 2);
    add("guest", "product", "sukuma-wiki", 4);
    store.setStock("sukuma-wiki", 0);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 4 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1 });
  });

  it("truly sold out, guest-only: moved at its own quantity", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "fresh-milk-1l", 1);
    add("guest", "product", "sukuma-wiki", 2);
    store.setStock("sukuma-wiki", 0);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "fresh-milk-1l": 1, "sukuma-wiki": 2 });
    expect(note).toMatchObject({ lines_added: 1, quantity_capped: 0, lines_not_merged: 0 });
  });

  it("a line moved earlier in the same merge counts: a later guest-only line it leaves no stock for is not moved", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "product", "fresh-milk-1l", 1);
    add("guest", "meal_kit", "ugali-na-sukuma", 1); // moves first, uses 3 sukuma
    add("guest", "product", "sukuma-wiki", 2);
    store.setStock("sukuma-wiki", 3);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "fresh-milk-1l": 1, "ugali-na-sukuma": 1 });
    expect(note).toMatchObject({ lines_added: 1, lines_not_merged: 1, items_not_merged: [{ slug: "sukuma-wiki" }] });
  });

  it("shared line above 99: capped at 99 (backend MAX_QUANTITY)", () => {
    const { store, signIn, add, read } = setUp();
    store.setStock("sukuma-wiki", 200);
    signIn("saved");
    add("saved", "product", "sukuma-wiki", 60);
    add("guest", "product", "sukuma-wiki", 50);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "sukuma-wiki": 99 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1 });
  });

  it("a kit sold out through one part (2 bunches, 3 per kit): the larger quantity is kept", () => {
    const { store, signIn, add, read } = setUp();
    signIn("saved");
    add("saved", "meal_kit", "ugali-na-sukuma", 1);
    add("guest", "meal_kit", "ugali-na-sukuma", 2);
    store.setStock("sukuma-wiki", 2);
    signIn("guest");
    const { quantities, note } = read("guest");
    expect(quantities).toEqual({ "ugali-na-sukuma": 2 });
    expect(note).toMatchObject({ lines_combined: 1, quantity_capped: 1 });
  });
});

describe("mock store merge at the 50-line limit (review §18; backend test_merge_into_a_full_account_basket_combines_shared_lines_and_names_the_rest)", () => {
  it("a full saved basket combines shared lines, and names the guest lines that do not fit", () => {
    // A catalogue big enough for a full basket: 52 in-stock copies of a real product.
    const many = Array.from({ length: 52 }, (_, i) => ({ ...products[0]!, slug: `item-${i}`, name_en: `Item ${i}`, name_sw: i === 51 ? "" : `Kitu ${i}` }));
    const store = createMockStore({ products: many, mealKits: [], deliveryZones });
    const signIn = (sid: string) => {
      expect(store.requestCode(sid, { phone: PHONE }, "ok").status).toBe(401);
      expect(store.confirmCode(sid, { code: MOCK_SMS_CODE }).status).toBe(200);
    };
    signIn("saved");
    for (let i = 0; i < 50; i += 1) expect(store.addLine("saved", { product: `item-${i}`, quantity: 1 }).status).toBe(200);
    // A 51st line is refused in the basket itself, as by the backend.
    expect(store.addLine("saved", { product: "item-50", quantity: 1 }).status).toBe(409);

    store.addLine("guest", { product: "item-0", quantity: 2 }); // shared
    store.addLine("guest", { product: "item-50", quantity: 3 }); // does not fit
    store.addLine("guest", { product: "item-51", quantity: 1 }); // does not fit; no Swahili name
    signIn("guest");
    const body = store.getBasket("guest").body as Body;
    expect(body.lines).toHaveLength(50);
    expect(body.lines.find((l) => l.product?.slug === "item-0")?.quantity).toBe(3);
    const note = body.warnings.find((w) => w.code === "basket_merged");
    expect(note).toMatchObject({ lines_combined: 1, lines_added: 0, lines_not_merged: 2, quantity_capped: 0 });
    expect(note?.items_not_merged).toEqual([
      // O-14 (contract v0.5.0): the guest's quantity, as the backend test.
      { kind: "product", slug: "item-50", name_en: "Item 50", name_sw: "Kitu 50", quantity: 3 },
      { kind: "product", slug: "item-51", name_en: "Item 51", name_sw: null, quantity: 1 },
    ]);
  });
});

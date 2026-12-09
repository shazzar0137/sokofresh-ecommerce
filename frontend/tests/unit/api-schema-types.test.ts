/**
 * The generated types must follow the contract's optional fields (integration
 * review §16 X-1). `AddLineRequest.quantity` has `default: 1` and is not
 * required; openapi-typescript's default (`defaultNonNullable`) made it
 * required, so the scripts pass `--default-non-nullable=false`.
 * These checks are enforced by `npm run typecheck` (tests are type-checked).
 */
import { describe, expectTypeOf, it } from "vitest";
import type { components } from "@/api/schema";

type AddLineRequest = components["schemas"]["AddLineRequest"];

describe("generated API types (X-1)", () => {
  it("AddLineRequest.quantity may be omitted (contract: default 1, not required)", () => {
    expectTypeOf<AddLineRequest["quantity"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<{ product: string }>().toMatchTypeOf<AddLineRequest>();
    expectTypeOf<{ product: string; quantity: 2 }>().toMatchTypeOf<AddLineRequest>();
  });
});

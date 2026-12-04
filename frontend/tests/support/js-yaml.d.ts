// Minimal types for js-yaml (dev-only; used to read shared/contracts/openapi.yaml in tests).
declare module "js-yaml" {
  export function load(text: string): unknown;
}

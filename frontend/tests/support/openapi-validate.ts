import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { load } from "js-yaml";

/**
 * A small validator for the parts of OpenAPI 3.0 our contract uses: $ref,
 * allOf/oneOf, type, nullable, enum, required, properties (no extra fields:
 * a mock with a field the API doesn't have is drift), items, string length,
 * pattern, numeric minimum/maximum. Test-only (review QA-4).
 */
type Schema = Record<string, unknown>;

export const spec = load(readFileSync(resolve(process.cwd(), "../shared/contracts/openapi.yaml"), "utf8")) as {
  paths: Record<
    string,
    Record<string, { responses: Record<string, { content?: Record<string, { schema: Schema }> }>; requestBody?: { content?: Record<string, { schema: Schema }> } }>
  >;
  components: { schemas: Record<string, Schema> };
};

function deref(schema: Schema): Schema {
  const ref = schema.$ref as string | undefined;
  return ref ? deref(spec.components.schemas[ref.split("/").pop()!]!) : schema;
}

export function validate(value: unknown, input: Schema, path = "$"): string[] {
  const schema = deref(input);
  if (value === null) return schema.nullable === true ? [] : [`${path}: null not allowed`];
  if (Array.isArray(schema.allOf)) return (schema.allOf as Schema[]).flatMap((s) => validate(value, s, path));
  if (Array.isArray(schema.oneOf)) {
    const ok = (schema.oneOf as Schema[]).filter((s) => validate(value, s, path).length === 0);
    return ok.length === 1 ? [] : [`${path}: matches ${ok.length} of oneOf`];
  }
  const errors: string[] = [];
  if (Array.isArray(schema.enum) && !(schema.enum as unknown[]).includes(value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || Array.isArray(value)) return [`${path}: not an object`];
      const props = (schema.properties ?? {}) as Record<string, Schema>;
      const obj = value as Record<string, unknown>;
      for (const key of (schema.required ?? []) as string[]) if (!(key in obj)) errors.push(`${path}.${key}: required`);
      for (const [key, v] of Object.entries(obj)) {
        if (!props[key]) {
          if (schema.additionalProperties === undefined || schema.additionalProperties === false) errors.push(`${path}.${key}: not in the contract`);
          continue;
        }
        errors.push(...validate(v, props[key]!, `${path}.${key}`));
      }
      break;
    }
    case "array":
      if (!Array.isArray(value)) return [`${path}: not an array`];
      value.forEach((v, i) => errors.push(...validate(v, schema.items as Schema, `${path}[${i}]`)));
      break;
    case "string":
      if (typeof value !== "string") return [`${path}: not a string`];
      if (typeof schema.maxLength === "number" && value.length > schema.maxLength) errors.push(`${path}: longer than ${schema.maxLength}`);
      if (typeof schema.minLength === "number" && value.length < schema.minLength) errors.push(`${path}: shorter than ${schema.minLength}`);
      if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) errors.push(`${path}: does not match ${schema.pattern}`);
      break;
    case "integer":
    case "number":
      if (typeof value !== "number" || (schema.type === "integer" && !Number.isInteger(value))) return [`${path}: not ${schema.type}`];
      if (typeof schema.minimum === "number" && value < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
      if (typeof schema.maximum === "number" && value > schema.maximum) errors.push(`${path}: above ${schema.maximum}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") errors.push(`${path}: not a boolean`);
      break;
  }
  return errors;
}

/** The response schema for a path, method and status, e.g. ("/api/v1/products", "get", "200"). */
export function responseSchema(path: string, method: string, status: string): Schema {
  const responses = spec.paths[path]?.[method]?.responses ?? {};
  // Error responses are declared per class ("4XX", "5XX") in our contract.
  const response = responses[status] ?? responses[`${status[0]}XX`];
  const content = response?.content ?? {};
  const media = content["application/json"] ?? content["application/problem+json"] ?? Object.values(content)[0];
  if (!media) throw new Error(`No ${status} schema for ${method.toUpperCase()} ${path} in the contract`);
  return media.schema;
}

/** The request body schema for a path and method, e.g. ("/api/v1/orders", "post"). */
export function requestSchema(path: string, method: string): Schema {
  const content = spec.paths[path]?.[method]?.requestBody?.content ?? {};
  const media = content["application/json"];
  if (!media) throw new Error(`No JSON request body for ${method.toUpperCase()} ${path} in the contract`);
  return media.schema;
}

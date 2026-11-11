import {
  canonicalJson,
  parseJson,
  validatePayload,
  type ObjectSchema,
  type Scalar,
} from "@servinexa/contracts";

export function apiTemplate(text: string, schema: ObjectSchema) {
  if (new TextEncoder().encode(text).length > 32_768)
    throw new Error("Template too large");
  const value = parseJson(text) as Record<string, Scalar>;
  validatePayload(schema, value);
  return canonicalJson(value, false);
}

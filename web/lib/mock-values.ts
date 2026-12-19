import {
  canonicalJson,
  numeric,
  PythonFloat,
  validatePayload,
  validateScalar,
  type ResponseObjectSchema,
  type Scalar,
  type ScalarSchema,
  type ValueSchema,
  type FlowValue,
} from "@servinexa/contracts";

function randomInteger(minimum: bigint, maximum: bigint) {
  const words = crypto.getRandomValues(new Uint32Array(2));
  const bits = (BigInt(words[0]!) << 32n) | BigInt(words[1]!);
  return minimum + ((maximum - minimum + 1n) * bits) / (1n << 64n);
}

function randomScalar(schema: ScalarSchema): Scalar {
  if (schema.enum)
    return schema.enum[
      Number(randomInteger(0n, BigInt(schema.enum.length - 1)))
    ]!;
  if (schema.type === "boolean") return randomInteger(0n, 1n) === 1n;
  if (schema.type === "string") {
    const length = Math.max(
      schema.minLength ?? 0,
      Math.min(schema.maxLength!, 12),
    );
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return [...crypto.getRandomValues(new Uint8Array(length))]
      .map((value) => alphabet[value % alphabet.length])
      .join("");
  }
  const minimum = numeric(schema.minimum!),
    maximum = numeric(schema.maximum!);
  if (
    schema.type === "integer" ||
    (typeof minimum === "bigint" && typeof maximum === "bigint")
  )
    return randomInteger(BigInt(minimum), BigInt(maximum));
  const ratio = Number(randomInteger(0n, 0xffffffffn)) / 0x100000000;
  const value = Number(minimum) * (1 - ratio) + Number(maximum) * ratio;
  if (Number.isFinite(value)) {
    const candidate = new PythonFloat(value);
    try {
      validateScalar(schema, candidate);
      return candidate;
    } catch {
      /* Retain exact bounds when float rounding crosses them. */
    }
  }
  return schema.minimum!;
}

export function randomMockResponse(schema: ResponseObjectSchema) {
  const randomValue = (schema: ValueSchema): FlowValue => {
    if (schema.type !== "array") return randomScalar(schema);
    const count = schema.minItems ?? Math.min(schema.maxItems, 2);
    if (schema.items.type === "object") {
      const properties = schema.items.properties;
      return Array.from({ length: count }, () =>
        Object.fromEntries(
          Object.entries(properties).map(([name, field]) => [
            name,
            randomScalar(field),
          ]),
        ),
      );
    }
    const items = schema.items;
    return Array.from({ length: count }, () => randomScalar(items));
  };
  const response = Object.fromEntries(
    Object.entries(schema.properties).map(([field, schema]) => [
      field,
      randomValue(schema),
    ]),
  );
  validatePayload(schema, response);
  return canonicalJson(response, false);
}

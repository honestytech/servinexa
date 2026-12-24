import {
  validateMapping,
  variableValue,
  type ValueSchema,
  type VariableDefinition,
} from "@servinexa/contracts";

export function fieldVariable(schema: ValueSchema): VariableDefinition {
  if (schema.type === "array") {
    return {
      type: "array",
      items: schema.items,
      max_items: schema.maxItems,
      ...(schema.minItems === undefined ? {} : { min_items: schema.minItems }),
      sensitivity: "public",
      persistence: "conversation",
    };
  }
  const { minLength, maxLength, ...scalar } = schema;
  return {
    ...scalar,
    ...(minLength === undefined ? {} : { min_length: minLength }),
    ...(maxLength === undefined ? {} : { max_length: maxLength }),
    sensitivity: "public",
    persistence: "conversation",
  };
}

export function compatibleFieldVariable(
  schema: ValueSchema | undefined,
  variable: VariableDefinition,
  direction: "inputs" | "outputs" = "outputs",
): boolean {
  if (!schema) return false;
  const actual = variableValue(variable);
  try {
    if (direction === "inputs") validateMapping(actual, schema);
    else validateMapping(schema, actual);
    return true;
  } catch {
    return false;
  }
}

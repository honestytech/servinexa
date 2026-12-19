const text = (maxLength: number) => ({
  type: "string",
  minLength: 1,
  maxLength,
});
const body = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export const experienceDocumentProperties = {
  definition: text(262144),
  capabilities: text(262144),
  canvas: body({
    positions: {
      type: "object",
      maxProperties: 128,
      additionalProperties: body({
        x: { type: "number" },
        y: { type: "number" },
      }),
    },
    names: {
      type: "object",
      maxProperties: 128,
      additionalProperties: text(120),
    },
  }),
  api_imports: {
    type: "object",
    maxProperties: 64,
    propertyNames: { maxLength: 256 },
    additionalProperties: body({
      document: text(262144),
      operation: text(4096),
    }),
  },
  api_connections: {
    type: "object",
    maxProperties: 64,
    propertyNames: { maxLength: 256 },
    additionalProperties: { type: "string", pattern: "^[a-f0-9]{32}$" },
  },
};

import { canonicalJson, type CapabilityVersion } from "@servinexa/contracts";

export function openApiEvidence(
  capability: CapabilityVersion,
  connector: {
    base_url?: string;
    auth_type?: string;
    auth_header?: string;
  } = {},
) {
  if (capability.execution.kind !== "http")
    throw new Error("HTTP fixture required");
  const { method, path } = capability.execution;
  const safe = ["GET", "HEAD", "OPTIONS"].includes(method);
  const slots = [...path.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]);
  const parameterNames = Object.keys(capability.inputs.properties).filter(
    (name) => safe || slots.includes(name),
  );
  const parameters = parameterNames.map((name) => ({
    in: slots.includes(name) ? "path" : "query",
    name,
    required: capability.inputs.required.includes(name),
    schema: capability.inputs.properties[name],
  }));
  const bodyNames = Object.keys(capability.inputs.properties).filter(
    (name) => !parameterNames.includes(name),
  );
  const auth = connector.auth_type ?? "none";
  const operation = {
    operationId: capability.id,
    summary: capability.description ?? `${method} ${path}`,
    parameters,
    ...(bodyNames.length
      ? {
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: Object.fromEntries(
                    bodyNames.map((name) => [
                      name,
                      capability.inputs.properties[name],
                    ]),
                  ),
                  required: capability.inputs.required.filter((name) =>
                    bodyNames.includes(name),
                  ),
                  additionalProperties: false,
                },
              },
            },
          },
        }
      : {}),
    responses: {
      "200": {
        description: "Owned provider response",
        content: { "application/json": { schema: capability.outputs } },
      },
    },
  };
  return {
    operation: `${method} ${path}`,
    document: canonicalJson(
      {
        openapi: "3.0.3",
        info: {
          title: "Owned API fixture",
          version: capability.contract_version,
        },
        servers: [{ url: connector.base_url ?? "https://example.com" }],
        ...(auth !== "none"
          ? {
              security: [{ auth: [] }],
              components: {
                securitySchemes: {
                  auth:
                    auth === "api_key"
                      ? {
                          type: "apiKey",
                          in: "header",
                          name: connector.auth_header ?? "X-API-Key",
                        }
                      : { type: "http", scheme: auth },
                },
              },
            }
          : {}),
        paths: { [path]: { [method.toLowerCase()]: operation } },
      },
      false,
    ),
  };
}

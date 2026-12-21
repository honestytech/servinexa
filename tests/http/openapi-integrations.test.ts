import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  canonicalJson,
  cloneJson,
  compileOpenApi,
  importOpenApiOperation,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  readOpenApi,
  parseFlatXml,
  serializeFlatXml,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { DisabledHttpConfiguration } from "../../apps/api/src/infrastructure/control-integrations.js";
import { normalizeExperienceDocument } from "../../apps/api/src/application/experience-document.js";
import { GoogleControlIdentity } from "../../apps/api/src/infrastructure/google-identity.js";
import { openApiEvidence } from "../fixtures/openapi.js";

const source = JSON.parse(
  readFileSync("demos/status-inquiry.mock.json", "utf8"),
);
const capability = parseCapability(source.capabilities[0]);
const configuration = () => ({
  openapi: openApiEvidence(capability),
  success_statuses: [200],
  connector: { base_url: "https://example.com", auth_type: "none" },
  egress: { origin: "https://example.com", addresses: ["93.184.216.34"] },
  success_contract: "Owned provider returns a typed status.",
  query_parameters: { identifier: "identifier" },
  output_parameters: { status: "/status" },
});
const validator = new DisabledHttpConfiguration(new Uint8Array(32).fill(1));
const specification = readOpenApi(openApiEvidence(capability).document);
const compiled = compileOpenApi(specification, specification.operations[0]!);
const importedDocument = () =>
  importOpenApiOperation(
    {
      definition: canonicalJson(source.experience),
      capabilities: canonicalJson(source.capabilities),
      canvas: { positions: {}, names: {} },
    },
    compiled.capability,
    compiled.connection,
  );
const normalize = (document: ExperienceDocument) =>
  normalizeExperienceDocument(
    document,
    new Uint8Array(32).fill(1),
    (value) => value === "synthetic-existing-credential",
  );

function arrayResponse() {
  const specification = JSON.parse(openApiEvidence(capability).document);
  specification.paths["/status"].get.responses["200"].content[
    "application/json"
  ].schema = {
    type: "object",
    properties: {
      items: {
        type: "array",
        maxItems: 30,
        items: {
          type: "object",
          properties: {
            id: { type: "string", maxLength: 32, readOnly: true },
            secret: { type: "string", maxLength: 32, writeOnly: true },
          },
          required: ["id", "secret"],
          additionalProperties: false,
        },
      },
    },
    required: ["items"],
    additionalProperties: false,
  };
  return specification;
}

it.each([false, true])(
  "excludes write-only response record fields and their required entries (reference=%s)",
  (reference) => {
    const specification = arrayResponse();
    if (reference) {
      const record =
        specification.paths["/status"].get.responses["200"].content[
          "application/json"
        ].schema.properties.items.items;
      specification.components = {
        schemas: { PrivateField: record.properties.secret },
      };
      record.properties.secret = {
        $ref: "#/components/schemas/PrivateField",
      };
    }
    const source = readOpenApi(canonicalJson(specification));
    const imported = compileOpenApi(source, source.operations[0]!);
    expect(imported.capability.outputs.properties.items).toEqual({
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        properties: { id: { type: "string", maxLength: 32 } },
        required: ["id"],
        additionalProperties: false,
      },
    });
  },
);

it.each([
  { version: "1.0", message: "Choose" },
  { version: "1.1", message: "Choose" },
  { version: "1.0", message: "Literal {authored}" },
  { version: "1.1", message: "Literal {authored}" },
])(
  "requires explicit prior conversion before importing array outputs into schema $version ($message)",
  ({ version, message }) => {
    const api = readOpenApi(canonicalJson(arrayResponse()));
    const imported = compileOpenApi(api, api.operations[0]!);
    const definition = {
      schema_version: version,
      id: "legacy.import",
      name: "Legacy flow",
      entry: "start",
      default_locale: "en",
      messages: { start: message, end: "Done" },
      nodes: {
        start: {
          type: "menu",
          message: "start",
          choices: [{ id: "finish", label: "Finish", target: "end" }],
        },
        end: { type: "end", message: "end" },
      },
    };
    const document = {
      definition: canonicalJson(definition),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
    };
    const original = cloneJson(document);
    expect(() =>
      importOpenApiOperation(
        document,
        imported.capability,
        imported.connection,
      ),
    ).toThrow(
      "Convert this flow to schema 1.2 explicitly before importing array outputs.",
    );
    expect(document).toEqual(original);
  },
);

it("imports arrays after explicit conversion without changing navigation or template semantics", () => {
  const api = readOpenApi(canonicalJson(arrayResponse()));
  const imported = compileOpenApi(api, api.operations[0]!);
  const definition = parseExperienceDraft({
    ...source.experience,
    schema_version: "1.2",
    navigation: { history_return: false, main_menu_return: false },
    messages: { ...source.experience.messages, done: "Status {status}" },
  });
  const document = importOpenApiOperation(
    {
      definition: canonicalJson(definition),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
    },
    imported.capability,
    imported.connection,
  );
  const updated = parseExperienceDraft(parseJson(document.definition));
  expect(updated.schema_version).toBe("1.3");
  expect(updated.navigation).toEqual(definition.navigation);
  expect(updated.messages).toEqual(definition.messages);
  expect(updated.nodes).toEqual(definition.nodes);
  expect(updated.variables.items).toMatchObject({
    type: "array",
    max_items: 30,
    sensitivity: "internal",
  });
});

it("pins XML body roots and validates immutable configuration against the XML specification", () => {
  const spec = {
    openapi: "3.0.3",
    info: { title: "XML request", version: "1.0.0" },
    servers: [{ url: "https://example.com" }],
    paths: {
      "/xml": {
        post: {
          operationId: "xml_request",
          requestBody: {
            required: true,
            content: {
              "application/xml": {
                schema: {
                  type: "object",
                  xml: { name: "order" },
                  properties: { identifier: { type: "string" } },
                  required: ["identifier"],
                  additionalProperties: false,
                },
                example: "<order><identifier>example</identifier></order>",
              },
            },
          },
          responses: { "200": { description: "Accepted" } },
        },
      },
    },
  };
  const compile = () => {
    const source = readOpenApi(canonicalJson(spec));
    return compileOpenApi(source, source.operations[0]!);
  };
  const original = compile();
  const configured = {
    ...configuration(),
    openapi: original.connection.openapi,
    xml_root: "order",
    query_parameters: {},
    body_parameters: { identifier: "identifier" },
    output_parameters: {},
  };
  expect(() =>
    validator.validate(original.capability, configured),
  ).not.toThrow();
  expect(() =>
    validator.validate(original.capability, {
      ...configured,
      xml_root: "another",
    }),
  ).toThrow("INVALID_OPENAPI_CONTRACT");
  expect(() =>
    validator.validate(original.capability, {
      ...configured,
      connector: {
        ...configured.connector,
        headers: { "Content-Type": "application/json" },
      },
    }),
  ).toThrow("INVALID_HTTP_CONFIGURATION");
  expect(() =>
    validator.validate(
      {
        ...original.capability,
        execution: {
          ...original.capability.execution,
          integration_revision: "unmatched.xml",
        },
      },
      configured,
    ),
  ).toThrow("INVALID_OPENAPI_CONTRACT");
  spec.paths["/xml"].post.requestBody.content[
    "application/xml"
  ].schema.xml.name = "another";
  spec.paths["/xml"].post.requestBody.content["application/xml"].example =
    "<another><identifier>example</identifier></another>";
  expect(compile().capability.execution).not.toEqual(
    original.capability.execution,
  );
});

it.each([
  '<!DOCTYPE request [<!ENTITY x SYSTEM "file:///etc/passwd">]><request><value>&x;</value></request>',
  "<request><value><nested /></value></request>",
  '<request xmlns="urn:example"><value>text</value></request>',
  "<request><value>a</value><value>b</value></request>",
  "<request><value>unclosed</request>",
  "<request><value>&unknown;</value></request>",
])(
  "rejects unsupported XML payloads without expanding entities: %s",
  (text) => {
    expect(() => parseFlatXml(text)).toThrow();
  },
);

it("preserves XML text and escapes mapped values without interpreting flow placeholders", () => {
  const values = { value: "a & <tag> café {unmapped}\rline" };
  expect(parseFlatXml(serializeFlatXml("request", values, true))).toEqual({
    root: "request",
    fields: values,
  });
});

it("pins edited request configuration including headers and rejects unsafe or contradictory headers", () => {
  const spec = JSON.parse(openApiEvidence(capability).document);
  if (capability.execution.kind !== "http")
    throw new Error("HTTP fixture required");
  const operation =
    spec.paths[capability.execution.path][
      capability.execution.method.toLowerCase()
    ];
  operation["x-servinexa-request-editor"] = true;
  const compile = () => {
    const source = readOpenApi(canonicalJson(spec));
    return compileOpenApi(source, source.operations[0]!);
  };
  const original = compile();
  operation["x-servinexa-headers"] = { "X-Client": "studio" };
  const changed = compile();
  expect(changed.connection.headers).toEqual({ "X-Client": "studio" });
  expect(changed.capability.execution).not.toEqual(
    original.capability.execution,
  );
  operation.servers = [{ url: "https://another.example.com" }];
  expect(compile().capability.execution).not.toEqual(
    changed.capability.execution,
  );
  for (const headers of [
    { Authorization: "secret" },
    { Cookie: "secret" },
    { "X-Client": "bad\r\nvalue" },
    { "X-Client": "{secret}" },
    { "X-Token": "secret" },
    { "X-Client": "one", "x-client": "two" },
  ]) {
    operation["x-servinexa-headers"] = headers;
    expect(compile).toThrow("public constant headers");
  }
  operation.requestBody = {
    required: true,
    content: {
      "application/json": {
        schema: { type: "object", properties: {}, additionalProperties: false },
      },
    },
  };
  operation["x-servinexa-headers"] = { "Content-Type": "text/plain" };
  expect(compile).toThrow("application/json Content-Type");
  delete operation.requestBody;
  operation["x-servinexa-headers"] = { "X-Client": "studio" };
  const final = compile();
  const configured = {
    ...configuration(),
    openapi: final.connection.openapi,
    connector: {
      ...configuration().connector,
      headers: final.connection.headers,
    },
  };
  expect(() => validator.validate(final.capability, configured)).not.toThrow();
  expect(() =>
    validator.validate(final.capability, {
      ...configured,
      connector: configuration().connector,
    }),
  ).toThrow("INVALID_OPENAPI_CONTRACT");
  expect(() => validator.validate(original.capability, configured)).toThrow(
    "INVALID_OPENAPI_CONTRACT",
  );
});

it("accepts OpenAPI and semantic contract versions under the real Google credential detector", () => {
  if (capability.execution.kind !== "http")
    throw new Error("HTTP fixture required");
  const evidence = openApiEvidence(capability);
  const specification = JSON.parse(evidence.document);
  specification.info.version = "1.0.0";
  specification.paths[capability.execution.path][
    capability.execution.method.toLowerCase()
  ].operationId = "versioned-status";
  const openapiSource = readOpenApi(canonicalJson(specification));
  const compiled = compileOpenApi(openapiSource, openapiSource.operations[0]!);
  const document = importOpenApiOperation(
    {
      definition: canonicalJson(source.experience),
      capabilities: canonicalJson([capability]),
      canvas: { positions: {}, names: {} },
    },
    compiled.capability,
    compiled.connection,
  );
  const normalize = (document: ExperienceDocument) =>
    normalizeExperienceDocument(document, new Uint8Array(32).fill(1), (value) =>
      GoogleControlIdentity.prototype.isCredential(value),
    );
  expect(normalize(document).api_imports).toEqual(document.api_imports);
  for (const credential of [
    Buffer.from(JSON.stringify({alg: "RS256"})).toString("base64url") + ".e30.c3ln",
    `SG.${"a".repeat(22)}.${"b".repeat(43)}`,
    `${Buffer.from("123456789012345678").toString("base64url")}.abcdef.${"a".repeat(27)}`,
    "svx_session_" + "x".repeat(43),
  ]) {
    expect(() =>
      normalize({
        ...document,
        api_imports: {
          [compiled.connection.capabilityKey]: {
            ...compiled.connection.openapi,
            document: canonicalJson({
              ...openapiSource.specification,
              "x-example": credential,
            }),
          },
        },
      }),
    ).toThrow("SECRET_PAYLOAD");
  }
});

it("retains public imported evidence and stricter authored policy through document normalization", () => {
  const document = importOpenApiOperation(
    importedDocument(),
    {
      ...compiled.capability,
      policy: { effect: "write", risk: "R3", confirmation_required: true },
    },
    compiled.connection,
  );
  const normalized = normalize(document);
  expect(normalized.api_imports).toEqual(document.api_imports);
  expect(JSON.parse(normalized.capabilities)[0].policy).toEqual({
    effect: "write",
    risk: "R3",
    confirmation_required: true,
  });

  const legacy = { ...normalized };
  delete legacy.api_imports;
  expect(normalize(legacy)).not.toHaveProperty("api_imports");
});

it("preserves bounded public connection references and rejects invalid IDs or capability keys", () => {
  const document = {
    ...importedDocument(),
    api_connections: { [compiled.connection.capabilityKey]: "a".repeat(32) },
  };
  expect(normalize(document).api_connections).toEqual(document.api_connections);
  for (const pointers of [
    { [compiled.connection.capabilityKey]: "not-an-integration" },
    { "missing:1.0": "a".repeat(32) },
  ])
    expect(() => normalize({ ...document, api_connections: pointers })).toThrow(
      "INVALID_API_CONNECTION",
    );
});

it("accepts public authentication scheme identifiers without treating them as credential values", () => {
  const evidence = openApiEvidence(capability, { auth_type: "api_key" });
  evidence.document = evidence.document.replaceAll('"auth"', '"api_key"');
  const document = {
    ...importedDocument(),
    api_imports: {
      [compiled.connection.capabilityKey]: evidence,
    },
  };
  expect(normalize(document).api_imports).toEqual(document.api_imports);
});

it.each([
  { ...compiled.connection.openapi, operation: "POST /different" },
  { ...compiled.connection.openapi, document: "{}" },
  {
    ...compiled.connection.openapi,
    document: compiled.connection.openapi.document.replace(
      '"maxLength":32',
      '"maxLength":31',
    ),
  },
  { ...compiled.connection.openapi, document: " ".repeat(262144) },
])(
  "rejects malformed, mismatched or oversized authored import evidence",
  (evidence) => {
    expect(() =>
      normalize({
        ...importedDocument(),
        api_imports: { [compiled.connection.capabilityKey]: evidence },
      }),
    ).toThrow("INVALID_OPENAPI_CONTRACT");
  },
);

it.each([
  { "x-secret": "synthetic-test-password" },
  { "x-example": "Bearer synthetic-test-token" },
  { "x-example": "synthetic-existing-credential" },
])(
  "rejects credentials embedded inside serialized public OpenAPI evidence",
  (content) => {
    expect(() =>
      normalize({
        ...importedDocument(),
        api_imports: {
          [compiled.connection.capabilityKey]: {
            ...compiled.connection.openapi,
            document: canonicalJson({
              ...specification.specification,
              ...content,
            }),
          },
        },
      }),
    ).toThrow("SECRET_PAYLOAD");
  },
);

it("requires a matching OpenAPI operation without dispatch or credentials", () => {
  expect(() => validator.validate(capability, configuration())).not.toThrow();
  const missing: Partial<ReturnType<typeof configuration>> = configuration();
  delete missing.openapi;
  expect(() => validator.validate(capability, missing)).toThrow(
    "OPENAPI_REQUIRED",
  );
});
it("rejects malformed, mismatched and manually altered external contracts", () => {
  for (const change of [
    { document: "{}", operation: "GET /status" },
    { ...openApiEvidence(capability), operation: "POST /different" },
    {
      ...openApiEvidence(capability),
      document: openApiEvidence(capability).document.replace(
        '"maxLength":32',
        '"maxLength":31',
      ),
    },
  ])
    expect(() =>
      validator.validate(capability, { ...configuration(), openapi: change }),
    ).toThrow("INVALID_OPENAPI_CONTRACT");
  expect(() =>
    validator.validate(capability, {
      ...configuration(),
      connector: {
        base_url: "https://example.com",
        auth_type: "bearer",
        auth_secret: "CONNECTOR_TEST_KEY",
      },
    }),
  ).toThrow("INVALID_OPENAPI_CONTRACT");
  expect(() =>
    validator.validate(capability, {
      ...configuration(),
      success_statuses: [201],
    }),
  ).toThrow("INVALID_OPENAPI_CONTRACT");
  for (const mismatch of [
    { query_parameters: {} },
    { query_parameters: { identifier: "renamed" } },
    { output_parameters: { status: "/nested/status" } },
    { output_parameters: {} },
  ])
    expect(() =>
      validator.validate(capability, { ...configuration(), ...mismatch }),
    ).toThrow("INVALID_OPENAPI_CONTRACT");
});

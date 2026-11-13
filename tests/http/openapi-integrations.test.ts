import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  canonicalJson,
  compileOpenApi,
  importOpenApiOperation,
  parseCapability,
  readOpenApi,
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
    "header.payload.signature",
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

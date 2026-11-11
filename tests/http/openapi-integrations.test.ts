import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseCapability } from "@servinexa/contracts";
import { DisabledHttpConfiguration } from "../../apps/api/src/infrastructure/control-integrations.js";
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

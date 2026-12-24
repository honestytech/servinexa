import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { canonicalJson, digest, PythonFloat } from "@servinexa/contracts";
import {
  httpOperationsConfiguration,
  loadHttpOperationsConfiguration,
} from "../../apps/api/src/config/http-operations.js";

const temporary: string[] = [];
afterEach(() => {
  for (const path of temporary.splice(0))
    rmSync(path, { recursive: true, force: true });
});
function configuration() {
  return {
    schema_version: 1,
    connections: [
      {
        tenant_id: "fixture-tenant",
        application_id: "a".repeat(32),
        revision: "a".repeat(32) + ".r1",
        permission: "fixture.read",
        approved_at: 2000000000,
        expires_at: 2000003600,
        read_only: true,
        capabilities: [],
        bindings: [],
        admission: {
          tenant_id: "fixture-tenant",
          application_id: "a".repeat(32),
          permission: "fixture.read",
          admission_public_key_environment: "FIXTURE_PUBLIC_KEY",
          subject_key_environment: "FIXTURE_SUBJECT_KEY",
        },
      },
    ],
    secret_references: [
      {
        tenant: "fixture-tenant",
        revision: "a".repeat(32) + ".r1",
        reference: "CONNECTOR_FIXTURE",
        environment: "SERVINEXA_OPERATION_SECRET_FIXTURE",
      },
    ],
  };
}
it("loads only explicitly configured owner-private regular files", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "servinexa-http-configuration-"),
  );
  temporary.push(directory);
  const file = join(directory, "operations.json");
  writeFileSync(file, JSON.stringify(configuration()), { mode: 0o600 });
  expect(loadHttpOperationsConfiguration({})).toBeUndefined();
  expect(
    loadHttpOperationsConfiguration({
      SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE: file,
    }),
  ).toEqual(configuration());
  chmodSync(file, 0o644);
  expect(() =>
    loadHttpOperationsConfiguration({
      SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE: file,
    }),
  ).toThrow();
  chmodSync(file, 0o600);
  const link = join(directory, "link.json");
  symlinkSync(file, link);
  expect(() =>
    loadHttpOperationsConfiguration({
      SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE: link,
    }),
  ).toThrow();
});
it("rejects mistyped read-only policy and mismatched admission scope", () => {
  const source = configuration();
  Reflect.set(source.connections[0]!, "read_only", "true");
  expect(() => httpOperationsConfiguration(source)).toThrow();
  source.connections[0]!.read_only = true;
  source.connections[0]!.admission.tenant_id = "another-tenant";
  expect(() => httpOperationsConfiguration(source)).toThrow();
});
it("restricts credential aliases to dedicated non-identity environment variables", () => {
  for (const name of [
    "DATABASE_URL",
    "SERVINEXA_EXECUTION_KEY",
    "FIXTURE_SUBJECT_KEY",
  ]) {
    const source = configuration();
    source.secret_references[0]!.environment = name;
    expect(() => httpOperationsConfiguration(source)).toThrow();
  }
  const source = configuration();
  source.connections[0]!.admission.subject_key_environment =
    source.secret_references[0]!.environment;
  expect(() => httpOperationsConfiguration(source)).toThrow();
});

it("requires exact tenant/app ownership and immutable IDs for protected tenant revision approvals", () => {
  const source = configuration();
  const approval = {
    tenant_id: source.connections[0]!.tenant_id,
    application_id: source.connections[0]!.application_id,
    integration_id: "b".repeat(32),
  };
  expect(httpOperationsConfiguration({ ...source, managed_revisions: [approval] }).managed_revisions).toEqual([approval]);
  for (const invalid of [
    { ...approval, tenant_id: "another" },
    { ...approval, application_id: "c".repeat(32) },
    { ...approval, integration_id: "latest" },
    { ...approval, approved: true },
  ]) expect(() => httpOperationsConfiguration({ ...source, managed_revisions: [invalid] })).toThrow();
  expect(() => httpOperationsConfiguration({ ...source, managed_revisions: [approval, approval] })).toThrow();
});

it("preserves exact capability numbers and digests when loading protected JSON", () => {
  const directory = mkdtempSync(
    join(tmpdir(), "servinexa-exact-configuration-"),
  );
  temporary.push(directory);
  const file = join(directory, "operations.json");
  const source = configuration();
  const capability = {
    id: "fixture.exact",
    contract_version: "1.0",
    inputs: {
      type: "object",
      properties: {
        counter: { type: "integer", minimum: 9007199254740993n },
        ratio: { type: "number", minimum: new PythonFloat(0.1) },
      },
      required: ["counter"],
      additionalProperties: false,
    },
    outputs: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    execution: {
      kind: "generic_operation",
      operation_id: "fixture.exact",
      operation_version: "1.0",
    },
    policy: { effect: "read", risk: "R0", confirmation_required: false },
  };
  Object.assign(source.connections[0]!, { capabilities: [capability] });
  writeFileSync(file, canonicalJson(source, false), { mode: 0o600 });
  const loaded = loadHttpOperationsConfiguration({
    SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE: file,
  })!;
  expect(digest(loaded.connections[0]!.capabilities[0])).toBe(
    digest(capability),
  );
});

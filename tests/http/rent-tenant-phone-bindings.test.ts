import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { digest } from "@servinexa/contracts";
import { httpIntegrationFingerprint } from "../../apps/api/src/infrastructure/http-capabilities.js";
import { rentTenantCapabilities } from "../../apps/api/src/integrations/rent-tenant/contracts.js";
import {
  rentTenantPhoneBindings,
  type RentTenantPhoneBindingConfiguration,
} from "../../apps/api/src/integrations/rent-tenant/phone-bindings.js";

const app = "a".repeat(32);
const configuration = (): RentTenantPhoneBindingConfiguration => ({
  schema_version: 1,
  profile: "verified_phone",
  tenant_id: "synthetic-tenant",
  application_id: app,
  revision: app + ".phone-r1",
  client_id: "existing-synthetic-client",
  landlord_reference: "approved-synthetic-landlord",
  tenant_issuer: "synthetic-issuer",
  credential_scope: "tenants:access",
  credential_reference: "CONNECTOR_EXISTING_RENT_TENANT",
  approval_ref: "synthetic-phone-approval",
  approved_at: 490,
  expires_at: 600,
  egress: {
    origin: "https://rent.example.invalid",
    addresses: ["93.184.216.34"],
  },
});
afterEach(() => vi.unstubAllEnvs());

it("adds support only to an explicitly approved phone profile without changing the existing contracts", () => {
  const baseline = rentTenantCapabilities();
  const source = { ...configuration(), support_enabled: true };
  const capabilities = rentTenantCapabilities(source);
  const bindings = rentTenantPhoneBindings(source, 500);
  expect(capabilities.slice(0, 7)).toEqual(baseline);
  expect(bindings.slice(0, 7)).toEqual(
    rentTenantPhoneBindings(configuration(), 500),
  );
  expect(capabilities).toHaveLength(8);
  const support = capabilities.at(-1)!;
  const manifest = JSON.parse(readFileSync(
    new URL("../../demos/rent-service.tenant-http.json", import.meta.url),
    "utf8",
  ));
  expect(manifest.operations.find(
    (operation: { operation_id: string }) =>
      operation.operation_id === support.id,
  )).toMatchObject({
    operation_id: support.id,
    operation_version: "1.0",
    contract_version: "1.1",
    contract_sha256: digest(support),
    input_schema_sha256: digest(support.inputs),
    output_schema_sha256: digest(support.outputs),
  });
  expect(support).toMatchObject({
    id: "rent.tenant.support",
    contract_version: "1.1",
    execution: {
      kind: "generic_operation",
      operation_id: "rent.tenant.support",
      operation_version: "1.0",
    },
    policy: { effect: "read", risk: "R0", confirmation_required: false },
    inputs: {
      properties: { lease_id: { type: "string", maxLength: 64 } },
      required: ["lease_id"],
      additionalProperties: false,
    },
    outputs: {
      properties: {
        contact_available: { type: "boolean" },
        phone: { type: "string", maxLength: 16 },
        email: { type: "string", maxLength: 254 },
        whatsapp_url: { type: "string", maxLength: 64 },
      },
      required: ["contact_available", "phone", "email", "whatsapp_url"],
      additionalProperties: false,
    },
  });
  expect(bindings.at(-1)).toMatchObject({
    capability_id: support.id,
    capability_digest: digest(support),
    version: "1.1",
    transport: {
      method: "POST",
      path: "/api/v1/tenant/operations/support",
      read_only: true,
    },
    context_headers: { "x-rent-tenant-subject": "verified_phone" },
    body_parameters: { lease_id: "lease_id" },
    output_parameters: {
      contact_available: "/contact_available",
      phone: "/phone",
      email: "/email",
      whatsapp_url: "/whatsapp_url",
    },
    sensitive_inputs: [],
    failure_codes: {
      "401": "FORBIDDEN",
      "403": "FORBIDDEN",
      "404": "FORBIDDEN",
    },
  });
  expect(httpIntegrationFingerprint(bindings.at(-1)!, support)).toMatch(
    /^[a-f0-9]{64}$/,
  );
  for (const support_enabled of [undefined, false]) {
    expect(rentTenantPhoneBindings(
      { ...configuration(), support_enabled }, 500,
    )).toHaveLength(7);
  }
  for (const support_enabled of ["true", 1, null]) {
    expect(() => rentTenantPhoneBindings(
      { ...configuration(), support_enabled }, 500,
    )).toThrow();
  }
});

it("binds all seven unchanged capability contracts to the exact normalized phone manifest", () => {
  const manifest = JSON.parse(
    readFileSync(
      new URL("../../demos/rent-service.tenant-http.json", import.meta.url),
      "utf8",
    ),
  ) as {
    operations: {
      operation_id: string;
      operation_version: string;
      contract_version: string;
      method: string;
      path: string;
      inputs: { properties: Record<string, unknown> };
      outputs: { properties: Record<string, unknown> };
      contract_sha256: string;
      input_schema_sha256: string;
      output_schema_sha256: string;
    }[];
  };
  const source = configuration();
  manifest.operations = manifest.operations.filter(
    (operation) => operation.operation_id !== "rent.tenant.support",
  );
  const original = structuredClone(source);
  const bindings = rentTenantPhoneBindings(source, 500);
  const capabilities = rentTenantCapabilities();
  expect(bindings).toHaveLength(7);
  expect(bindings.map((binding) => binding.capability_id)).toEqual(
    manifest.operations.map((operation) => operation.operation_id),
  );
  for (const [index, binding] of bindings.entries()) {
    const operation = manifest.operations[index]!;
    const capability = capabilities[index]!;
    const enrollment = operation.operation_id === "rent.tenant.enroll";
    expect(digest(capability)).toBe(operation.contract_sha256);
    expect(digest(capability.inputs)).toBe(operation.input_schema_sha256);
    expect(digest(capability.outputs)).toBe(operation.output_schema_sha256);
    expect(binding).toMatchObject({
      tenant_id: source.tenant_id,
      version: operation.contract_version,
      integration_revision: source.revision,
      capability_digest: operation.contract_sha256,
      connector: {
        base_url: source.egress.origin,
        auth_type: "bearer",
        auth_secret: source.credential_reference,
        headers: {
          "Content-Type": "application/json",
          "X-Rent-Operation-Version": operation.operation_version,
          "X-Rent-Contract-Version": operation.contract_version,
        },
      },
      egress: source.egress,
    });
    expect(binding.transport).toEqual({
      method: operation.method,
      path: operation.path,
      ...(enrollment ? {} : { read_only: true }),
    });
    expect(binding.context_headers).toEqual({
      "x-rent-tenant-subject": "verified_phone",
      ...(enrollment ? { "x-rent-tenant-confirmation": "confirmation" } : {}),
    });
    expect(binding.body_parameters).toEqual(
      Object.fromEntries(
        Object.keys(operation.inputs.properties).map((name) => [name, name]),
      ),
    );
    expect(binding.output_parameters).toEqual(
      Object.fromEntries(
        Object.keys(operation.outputs.properties).map((name) => [
          name,
          "/" + name,
        ]),
      ),
    );
    expect(binding.sensitive_inputs).toEqual(
      enrollment ? ["invitation_code"] : [],
    );
    expect(binding.request_proof).toBeUndefined();
    expect(binding.connector.header_secrets).toEqual({});
    expect(binding.connector.auth_username_secret).toBeNull();
    expect(binding.connector.query_params).toEqual({});
    expect(binding.success_statuses).toEqual([200]);
    expect(binding.provider_idempotency).toBe(false);
  }
  expect(source).toEqual(original);
  bindings[0]!.egress.addresses = ["8.8.8.8"];
  expect(source).toEqual(original);
  expect(bindings[1]!.egress).toEqual(original.egress);
});

it("registers the phone and confirmation context mappings with the generic HTTP binding validator", () => {
  const capabilities = rentTenantCapabilities();
  for (const [index, binding] of rentTenantPhoneBindings(
    configuration(),
    500,
  ).entries()) {
    expect(httpIntegrationFingerprint(binding, capabilities[index]!)).toMatch(
      /^[a-f0-9]{64}$/,
    );
  }
});

it("requires the definitive enrollment envelope and keeps ambiguous failures out of definitive statuses", () => {
  const enrollment = rentTenantPhoneBindings(configuration(), 500).find(
    (binding) => binding.capability_id === "rent.tenant.enroll",
  )!;
  expect(enrollment.definitive_failure_statuses).toEqual([
    400, 401, 403, 404, 409, 413, 415,
  ]);
  for (const response of Object.values(enrollment.failure_response!)) {
    expect(response).toMatchObject({
      "/error/outcome": "not_applied",
      "/cleared_code": "",
    });
  }
  expect(enrollment.failure_response!["403"]!["/error/code"]).toContain(
    "TENANT_TRANSPORT_REQUIRED",
  );
  expect(enrollment.failure_response!["409"]!["/error/code"]).toEqual([
    "CONFIRMATION_REQUIRED",
    "ENROLLMENT_CANCELLED",
  ]);
});

it("rejects implicit upgrades, signing material, missing approval scope and unsafe destinations", () => {
  for (const mutation of [
    { profile: undefined },
    { profile: "signed_subject" },
    { application_id: "other-app" },
    { revision: "other-app.r1" },
    { client_id: "" },
    { landlord_reference: "" },
    { tenant_issuer: "" },
    { credential_scope: "admin" },
    { credential_reference: "literal-bearer" },
    { approval_ref: "" },
    { approved_at: 501 },
    { expires_at: 500 },
    { expires_at: 490 + 31 * 86400 },
    { audience: "https://rent.example.invalid" },
    { key_id: "old-signing-key" },
    { public_key: "old-public-key" },
    { admission_public_key_environment: "OLD_SIGNED_PUBLIC_KEY" },
    { subject_key_environment: "OLD_SUBJECT_KEY" },
    { request_proof: {} },
    { timeout_ms: 99 },
    { timeout_ms: 5001 },
    {
      egress: {
        origin: "http://rent.example.invalid",
        addresses: ["93.184.216.34"],
      },
    },
    {
      egress: {
        origin: "https://rent.example.invalid/tenant",
        addresses: ["93.184.216.34"],
      },
    },
    {
      egress: {
        origin: "https://rent.example.invalid",
        addresses: ["169.254.169.254"],
      },
    },
    {
      egress: {
        origin: "https://rent.example.invalid",
        addresses: [],
      },
    },
    {
      egress: { ...configuration().egress, public_key: "old-key" },
    },
  ]) {
    expect(() =>
      rentTenantPhoneBindings({ ...configuration(), ...mutation }, 500),
    ).toThrow();
  }
  for (const now of [NaN, Infinity, -1, 489, 600]) {
    expect(() => rentTenantPhoneBindings(configuration(), now)).toThrow();
  }
});

it("permits loopback bindings only through an explicit test-only fixture opt-in", () => {
  const source = configuration();
  source.egress = {
    origin: "http://127.0.0.1:23456",
    addresses: ["127.0.0.1"],
    local_fixture: true,
  };
  vi.stubEnv("NODE_ENV", "production");
  expect(() => rentTenantPhoneBindings(source, 500, true)).toThrow();
  vi.stubEnv("NODE_ENV", "test");
  expect(() => rentTenantPhoneBindings(source, 500)).toThrow();
  expect(rentTenantPhoneBindings(source, 500, true)).toHaveLength(7);
});

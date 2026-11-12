import {
  chmodSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  nativeUssd,
  nativeUssdConfiguration,
  type NativeUssdConfiguration,
} from "./native-ussd.js";

const configuration = (): NativeUssdConfiguration => ({
  schema_version: 1,
  connections: [
    {
      market_id: "CD",
      tenant_id: "owned",
      application_id: "a".repeat(32),
      eligibility: {
        country: "CD",
        sector: "service",
        channel: "ussd",
        provider: "ussd_xmlrpc",
        runtime_placement: "managed_gcp",
        processing_region: "owned-test-region",
      },
      binding_id: "b".repeat(32),
      version_id: "c".repeat(32),
      fingerprint: "d".repeat(64),
      approval_ref: "owned-approval",
      approved_at: 1000,
      expires_at: 2000,
      service_key: "779",
      provider_connection_id: "e".repeat(32),
      provider_revision: 2,
      integrations: [],
      secrets: [],
      grants: [],
    },
  ],
});

describe("protected native USSD configuration", () => {
  it("defaults to disabled and requires deployment-specific approval and an owner-private canonical file", () => {
    expect(nativeUssd({})).toBeUndefined();
    const directory = realpathSync(
      mkdtempSync(join(tmpdir(), "servinexa-native-ussd-")),
    );
    const file = join(directory, "native.json");
    try {
      writeFileSync(file, JSON.stringify(configuration()), { mode: 0o600 });
      const env = {
        SERVINEXA_NATIVE_USSD: "xmlrpc",
        DEPLOY_ID: "owned",
        SERVINEXA_NATIVE_USSD_APPROVED: "owned",
        SERVINEXA_NATIVE_USSD_CONFIG_FILE: file,
      };
      expect(nativeUssd(env)).toEqual(configuration());
      expect(() =>
        nativeUssd({ ...env, SERVINEXA_NATIVE_USSD_APPROVED: "other" }),
      ).toThrow();
      chmodSync(file, 0o644);
      expect(() => nativeUssd(env)).toThrow();
      chmodSync(file, 0o600);
      symlinkSync(file, join(directory, "link.json"));
      expect(() =>
        nativeUssd({
          ...env,
          SERVINEXA_NATIVE_USSD_CONFIG_FILE: join(directory, "link.json"),
        }),
      ).toThrow();
      writeFileSync(
        file,
        '{"schema_version":1,"schema_version":1,"connections":[]}',
      );
      expect(() => nativeUssd(env)).toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("rejects ambiguous routing, unbounded approvals, missing grants and caller-supplied extensions", () => {
    const base = configuration();
    const connection = base.connections[0]!;
    for (const invalid of [
      { ...base, extra: true },
      { ...base, connections: [connection, connection] },
      {
        ...base,
        connections: [{ ...connection, expires_at: 1000 + 31 * 86400 }],
      },
      { ...base, connections: [{ ...connection, grants: undefined }] },
      { ...base, connections: [{ ...connection, environment: "sandbox" }] },
      {
        ...base,
        connections: [
          {
            ...connection,
            grants: [
              {
                capability_id: "lookup",
                version: "1.0",
                permission: "read",
                risks: ["R0"],
                resource_field: "identifier",
              },
            ],
          },
        ],
      },
    ])
      expect(() => nativeUssdConfiguration(invalid)).toThrow();
  });
  it("copies explicit grant and credential scopes and refuses private egress in deployable configuration", () => {
    const source = configuration();
    const connection = source.connections[0]!;
    const resources = ["owned-account"];
    connection.grants = [
      {
        capability_id: "owned.lookup",
        version: "1.0",
        permission: "read",
        risks: ["R0"],
        resource_field: "identifier",
        resource_ids: resources,
      },
    ];
    connection.secrets = [
      {
        revision: "owned.v1",
        reference: "CONNECTOR_OWNED",
        environment: "OWNED_API_KEY",
      },
    ];
    const parsed = nativeUssdConfiguration(source);
    resources[0] = "changed";
    expect(parsed.connections[0]!.grants[0]!.resource_ids).toEqual([
      "owned-account",
    ]);
    expect(() =>
      nativeUssdConfiguration({
        ...source,
        connections: [
          {
            ...connection,
            integrations: [
              {
                tenant_id: "owned",
                egress: {
                  origin: "https://127.0.0.1",
                  addresses: ["127.0.0.1"],
                  local_fixture: true,
                },
              },
            ],
          },
        ],
      }),
    ).toThrow();
  });
  it("allows markets to reuse a service key under independently authenticated provider scopes", () => {
    const source = configuration();
    source.connections.push({
      ...source.connections[0]!,
      market_id: "other.market",
      tenant_id: "other.tenant",
      application_id: "f".repeat(32),
      binding_id: "1".repeat(32),
      version_id: "2".repeat(32),
      provider_connection_id: "3".repeat(32),
    });
    expect(nativeUssdConfiguration(source).connections).toHaveLength(2);
    expect(() =>
      nativeUssdConfiguration({
        ...source,
        connections: [{ ...source.connections[0]!, service_key: "779\n" }],
      }),
    ).toThrow();
  });
});

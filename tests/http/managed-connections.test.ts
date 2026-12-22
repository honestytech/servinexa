import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  canonicalJson,
  digest,
  parseCapability,
  type ControlIdentity,
  type ManagedConnectionChange,
  type ManagedConnectionView,
  type Page,
} from "@servinexa/contracts";
import { createApp, type LocalPlatformOptions } from "../../apps/api/src/app.js";
import {
  ControlPlane,
  ControlRejected,
  type ControlCollection,
  type ControlRepository,
  type Workspace,
} from "../../apps/api/src/application/control-plane.js";
import { ManagedConnections, managedConnectionDocument, validateManagedConnection, type ManagedConnectionRegistration } from "../../apps/api/src/application/managed-connections.js";
import * as managedConnectionValidation from "../../apps/api/src/application/managed-connections.js";
import { ManagedConnectionCredentials } from "../../apps/api/src/infrastructure/managed-connection-credentials.js";
import { approvedManagedHttpOperations } from "../../apps/api/src/bootstrap/managed-http-operations.js";
import type { HttpOperationsConfiguration } from "../../apps/api/src/config/http-operations.js";
import { parseConnector } from "../../apps/api/src/application/connectors.js";
import type { HttpOperationConnection } from "../../apps/api/src/bootstrap/http-operations.js";

const closes: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closes.splice(0)) await close();
});
const capability = parseCapability({
  id: "fixture.status",
  contract_version: "1.0",
  inputs: {
    type: "object",
    properties: { identifier: { type: "string", maxLength: 64 } },
    required: ["identifier"],
    additionalProperties: false,
  },
  outputs: {
    type: "object",
    properties: { state: { type: "string", maxLength: 32 } },
    required: ["state"],
    additionalProperties: false,
  },
  execution: {
    kind: "generic_operation",
    operation_id: "fixture.status",
    operation_version: "1.0",
  },
  policy: { effect: "read", risk: "R0", confirmation_required: false },
});
const id = "a".repeat(32);
const route = `/api/v1/control/connect/apps/${id}/managed-actions/fixture.status/1.0/connection`;
const fingerprint = digest(capability);
const url = route + "?digest=" + fingerprint;
const secret = "owned-provider-credential-000001";
const settings = (): ManagedConnectionChange => ({
  capability_digest: fingerprint,
  environment: "sandbox",
  expected_revision: 0,
  registered_revision: null,
  configuration: {
    name: "Owned status",
    base_url: "https://example.com",
    method: "GET",
    path: "/status",
    auth_type: "bearer",
    auth_header: "Authorization",
    auth_location: "header",
    timeout_seconds: 4,
    path_parameters: {},
    query_parameters: { identifier: "identifier" },
    body_parameters: {},
    output_parameters: { state: "/state" },
  },
  credentials: { secret },
});
function setup(options: LocalPlatformOptions = {}) {
  const key = randomBytes(32);
  const actor: ControlIdentity = {
    actor_id: "developer",
    tenant_id: "owned",
    role: "admin",
    development: true,
    production_allowed: false,
  };
  const workspace: Workspace = {
    app: {
      id,
      tenant_id: "owned",
      name: "Owned",
      description: "",
      status: "active",
      version: 0,
      created_at: 1,
      environment: "sandbox",
    },
    drafts: [
      {
        id: "b".repeat(32),
        title: "Owned",
        base_version: 0,
        revision: 1,
        status: "draft",
        created_at: 1,
        definition: "{}",
        capabilities: canonicalJson([capability], false),
        canvas: { positions: {}, names: {} },
      },
    ],
    versions: [],
    integrations: [],
    bindings: [],
    simulations: [],
    audit: [],
  };
  const repository: ControlRepository = {
    async managedConnection(tenant, app, capabilityId, version, expectedDigest) {
      if (tenant !== "owned" || app !== id)
        throw new ControlRejected(404, "NOT_FOUND");
      const contracts = [...workspace.drafts, ...workspace.versions]
        .flatMap((record) => (JSON.parse(record.capabilities) as unknown[]).map(parseCapability));
      const records = workspace.integrations.filter((record) => {
        const contract = parseCapability(JSON.parse(record.capability));
        return record.mode === "managed" && contract.id === capabilityId && contract.contract_version === version;
      });
      const saved = contracts.find((contract) => digest(contract) === expectedDigest);
      return {
        app: workspace.app, drafts: [], versions: [],
        ...(saved ? {saved_capability: saved} : {}),
        integrations: records.slice(0, 10),
        conflicting_contract: records.some((record) => digest(parseCapability(JSON.parse(record.capability))) !== expectedDigest),
      };
    },
    async managedRevision(tenant, app, revision) {
      return tenant === "owned" && app === id
        ? workspace.integrations.find((record) => record.id === revision && record.mode === "managed")
        : undefined;
    },
    async collection<K extends ControlCollection>(
      _tenant: string,
      _app: string,
      kind: K,
      offset: number,
      limit: number,
    ) {
      return {
        items: workspace[kind].slice(offset, offset + limit),
        offset,
        limit,
        total: workspace[kind].length,
      } as Page<Workspace[K][number]>;
    },
    application: async (tenant, app) =>
      tenant === "owned" && app === id ? workspace.app : undefined,
    applications: async () => [workspace.app],
    integrationReferences: async () => [],
    sandboxUsage: async () => null,
    createApplication: async () => {},
    tenants: async () => [],
    createTenant: async () => {},
    async workspace(tenant, app, work) {
      if (tenant !== "owned" || app !== id)
        throw new ControlRejected(404, "NOT_FOUND");
      return work(workspace);
    },
  };
  const control = new ControlPlane({
    repository,
    validationKey: key,
    templates: [],
    clock: () => 2000000000,
    newId: () => randomBytes(16).toString("hex"),
    identity: {
      development: true,
      isCredential: (value) => value === "studio-credential",
      async verify(token) {
        if (
          !["admin", "viewer", "editor", "other", "operator"].includes(
            String(token),
          )
        )
          throw new ControlRejected(403, "FORBIDDEN");
        return {
          ...actor,
          role:
            token === "viewer" || token === "editor" || token === "operator"
              ? token
              : "admin",
          tenant_id: token === "other" ? "another" : "owned",
        };
      },
    },
    integrations: {
      validate() {
        throw new Error("No HTTP conversion");
      },
    },
    runtime: {
      async run() {
        throw new Error("No execution");
      },
    },
  });
  const app = createApp(control, options);
  closes.push(() => app.close());
  const request = (
    method: "GET" | "PUT",
    payload?: ManagedConnectionChange,
    token = "admin",
  ) =>
    app.inject({
      method,
      url: method === "GET" ? url : route,
      headers: { authorization: "Bearer " + token },
      ...(payload ? { payload } : {}),
    });
  return { app, control, workspace, key, request, actor };
}

it.each(["mock", "http"] as const)(
  "does not count %s history toward the managed connection revision limit",
  async (mode) => {
    const s = setup();
    s.workspace.integrations = Array.from({length: 2005}, (_, index) => ({
      id: (index + 1).toString(16).padStart(32, "0"),
      name: "Retained response",
      mode,
      revision: index + 1,
      capability: canonicalJson(capability),
      response: '{"state":"available"}',
      configuration: "{}",
      approved: false,
      execution_enabled: false,
    }));
    const saved = await s.request("PUT", settings());
    expect(saved.statusCode, saved.body).toBe(201);
    expect(saved.json()).toMatchObject({state: "pending_activation"});
    expect(saved.json().history).toHaveLength(1);
    expect(s.workspace.integrations.filter((record) => record.mode === mode)).toHaveLength(2005);
  },
);

it.each(["contract", "application"] as const)(
  "preserves the managed revision limit per %s independently of unrelated integrations",
  async (scope) => {
    const s = setup();
    const change = settings();
    change.configuration.auth_type = "none";
    delete change.credentials;
    expect((await s.request("PUT", change)).statusCode).toBe(201);
    const original = s.workspace.integrations[0]!;
    const document = managedConnectionDocument(original);
    const limit = scope === "contract" ? 64 : 1024;
    s.workspace.integrations = Array.from({length: limit}, (_, index) => {
      const contract = scope === "contract" ? capability : parseCapability({
        ...capability, id: "fixture.history." + Math.floor(index / 64),
      });
      return {
        ...original, id: (index + 1).toString(16).padStart(32, "0"),
        revision: index % 64 + 1,
        capability: canonicalJson(contract),
        configuration: canonicalJson({...document, capability_digest: digest(contract)}),
      };
    });
    change.expected_revision = scope === "contract" ? 64 : 0;
    const rejected = await s.request("PUT", change);
    expect(rejected.statusCode, rejected.body).toBe(429);
    expect(rejected.json()).toEqual({error: "MANAGED_CONNECTION_HISTORY_LIMIT"});
    s.workspace.integrations.pop();
    if (scope === "contract") change.expected_revision--;
    const accepted = await s.request("PUT", change);
    expect(accepted.statusCode, accepted.body).toBe(201);
  },
);

it("creates immutable tenant revisions, retains write-only credentials, and redacts every collection response", async () => {
  const s = setup();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("No provider requests"));
  const initial = await s.request("GET");
  expect(initial.statusCode).toBe(200);
  expect(initial.json()).toMatchObject({
    state: "unconfigured",
    revision: 0,
    configuration: null,
  });
  const first = await s.request("PUT", settings());
  expect(first.statusCode).toBe(201);
  expect(first.json()).toMatchObject({
    state: "pending_activation",
    revision: 1,
    registered_revision: null,
    credentials: { secret: true, username: false },
  });
  expect(first.body).not.toContain(secret);
  const prior = structuredClone(s.workspace.integrations[0]!);
  const document = managedConnectionDocument(prior);
  expect(prior.configuration).not.toContain(secret);
  const cipher = new ManagedConnectionCredentials(s.key);
  expect(
    cipher.open(
      "owned",
      id,
      "sandbox",
      prior.id,
      "secret",
      (document.credentials.secret as { sealed: string }).sealed,
    ),
  ).toBe(secret);
  const change = settings();
  change.expected_revision = 1;
  change.configuration.path = "/status-v2";
  delete change.credentials;
  expect((await s.request("PUT", change)).statusCode).toBe(201);
  expect(s.workspace.integrations[1]).toEqual(prior);
  const current = s.workspace.integrations[0]!;
  expect(
    cipher.open(
      "owned",
      id,
      "sandbox",
      current.id,
      "secret",
      (
        managedConnectionDocument(current).credentials.secret as {
          sealed: string;
        }
      ).sealed,
    ),
  ).toBe(secret);
  const collection = await s.app.inject({
    url: `/api/v1/control/connect/apps/${id}/integrations`,
    headers: { authorization: "Bearer admin" },
  });
  expect(collection.statusCode).toBe(200);
  expect(
    collection
      .json()
      .items.every(
        (item: { configuration: string }) => item.configuration === "{}",
      ),
  ).toBe(true);
  expect(collection.body).not.toContain("sealed");
  expect(s.workspace.audit.map((item) => item.action)).toEqual([
    "connection.revision.saved",
    "connection.revision.saved",
  ]);
  expect(s.workspace.drafts[0]!.revision).toBe(1);
  expect(s.workspace.versions).toEqual([]);
  expect(s.workspace.bindings).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["viewer", "editor", "operator", "other"])(
  "rejects unauthorized writes for %s without creating revisions",
  async (token) => {
    const s = setup();
    expect((await s.request("PUT", settings(), token)).statusCode).toBe(
      token === "other" ? 404 : 403,
    );
    expect(s.workspace.integrations).toEqual([]);
    expect((await s.request("GET", undefined, token)).statusCode).toBe(
      token === "other" ? 404 : token === "operator" ? 403 : 200,
    );
  },
);

it("rejects stale saves, environment changes, unowned contracts and authority fields", async () => {
  const s = setup();
  expect((await s.request("PUT", settings())).statusCode).toBe(201);
  const stale = await s.request("PUT", settings());
  expect(stale.statusCode).toBe(409);
  expect(stale.json().error).toBe("MANAGED_CONNECTION_CONFLICT");
  const mismatch = {
    ...settings(),
    expected_revision: 1,
    environment: "production" as const,
  };
  expect((await s.request("PUT", mismatch)).statusCode).toBe(409);
  expect(
    (
      await s.request("PUT", {
        ...settings(),
        capability_digest: "0".repeat(64),
      })
    ).statusCode,
  ).toBe(409);
  const authority = await s.app.inject({
    method: "PUT",
    url: route,
    headers: { authorization: "Bearer admin" },
    payload: { ...settings(), expected_revision: 1, approved: true },
  });
  expect(authority.statusCode).toBe(422);
  expect(s.workspace.integrations).toHaveLength(1);
});

it.each([
  (change: ManagedConnectionChange) => {
    change.configuration.auth_header = "";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.auth_type = "header";
    change.configuration.auth_header = "Accept-Encoding";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.auth_type = "header";
    change.configuration.auth_header = "X-Servinexa-Invocation-Id";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.base_url = "https://user:password@example.com";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.base_url = "http://example.com";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.query_parameters = { field: "not-an-input" };
  },
  (change: ManagedConnectionChange) => {
    change.configuration.output_parameters = { invented: "/state" };
  },
  (change: ManagedConnectionChange) => {
    change.configuration.path = "//different.example/path";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.path = "/items/{id}";
  },
  (change: ManagedConnectionChange) => {
    delete change.credentials;
  },
  (change: ManagedConnectionChange) => {
    change.configuration.auth_location = "query";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.path = "/" + "x".repeat(1024);
  },
  (change: ManagedConnectionChange) => {
    change.configuration.query_parameters = {};
  },
  (change: ManagedConnectionChange) => {
    change.configuration.output_parameters = {};
  },
  (change: ManagedConnectionChange) => {
    change.configuration.query_parameters = { identifier: "" };
  },
  (change: ManagedConnectionChange) => {
    change.configuration.query_parameters = Object.fromEntries(
      Array.from({length: 33}, (_, index) => ["field" + index, "identifier"]),
    );
  },
  (change: ManagedConnectionChange) => {
    change.configuration.body_parameters = { identifier: "identifier" };
  },
  (change: ManagedConnectionChange) => {
    change.configuration.method = "POST";
  },
  (change: ManagedConnectionChange) => {
    change.configuration.path = "/%2e%2e/status";
  },
])(
  "rejects invalid endpoints, mappings and missing credentials",
  async (mutate) => {
    const s = setup(),
      change = settings();
    mutate(change);
    expect((await s.request("PUT", change)).statusCode).toBe(422);
    expect(s.workspace.integrations).toEqual([]);
  },
);

it("uses the lock-free scoped reader and keeps root output pointers distinct from empty inputs", async () => {
  const s = setup();
  const lock = vi.spyOn(s.control.options.repository, "workspace")
    .mockRejectedValue(new Error("GET must not lock or load workspace history"));
  const read = vi.spyOn(s.control.options.repository, "managedConnection");
  expect((await s.request("GET")).statusCode).toBe(200);
  expect(read).toHaveBeenCalledWith("owned", id, capability.id, capability.contract_version, fingerprint);
  expect(lock).not.toHaveBeenCalled();
  lock.mockRestore();
  const change = settings();
  change.configuration.output_parameters.state = "";
  expect((await s.request("PUT", change)).statusCode).toBe(201);
  expect((await s.request("GET")).json().configuration.output_parameters).toEqual({state: ""});
});

it("skips absent legacy capability collections but rejects malformed retained draft/publication collections", async () => {
  const s = setup();
  const legacy = {...s.workspace.drafts[0]!, id: "c".repeat(32)};
  delete (legacy as Partial<typeof legacy>).capabilities;
  const publication = {
    ...legacy, id: "d".repeat(32), version: 1, draft_id: legacy.id,
    fingerprint: "f".repeat(64), published_by: s.actor.actor_id, published_at: 1,
  };
  s.workspace.drafts.push(legacy);
  s.workspace.versions.push(publication);
  expect((await s.request("PUT", settings())).statusCode).toBe(201);
  const change = {...settings(), expected_revision: 1};
  for (const record of [legacy, publication]) {
    for (const invalidCollection of ["{}", "null", "[{}]", "not-json"]) {
      record.capabilities = invalidCollection;
      expect((await s.request("PUT", change)).statusCode).toBe(422);
      expect(s.workspace.integrations).toHaveLength(1);
    }
    delete (record as Partial<typeof record>).capabilities;
  }
});

it("only allows read POST with protected read-only approval and rejects safe-method bodies", () => {
  const configuration = settings().configuration;
  configuration.method = "POST";
  expect(() => validateManagedConnection(capability, configuration)).toThrow("INVALID_MANAGED_CONNECTION");
  expect(validateManagedConnection(capability, configuration, true).method).toBe("POST");
  configuration.method = "PUT";
  expect(() => validateManagedConnection(capability, configuration, true)).toThrow("INVALID_MANAGED_CONNECTION");
  for (const method of ["GET", "HEAD", "OPTIONS"] as const) {
    configuration.method = method;
    configuration.body_parameters = {identifier: "identifier"};
    expect(() => validateManagedConnection(capability, configuration, true)).toThrow("INVALID_MANAGED_CONNECTION");
  }
});

it("preserves valid Basic credentials without revealing or accepting cross-scope credentials", async () => {
  const s = setup(),
    change = settings();
  change.configuration.auth_type = "basic";
  change.credentials = { secret: secret + "é🔐", username: "owned-user-é🔐" };
  const result = await s.request("PUT", change);
  expect(result.statusCode).toBe(201);
  const record = s.workspace.integrations[0]!;
  const sealed = (
    managedConnectionDocument(record).credentials.username as { sealed: string }
  ).sealed;
  const cipher = new ManagedConnectionCredentials(s.key);
  expect(
    cipher.open("owned", id, "sandbox", record.id, "username", sealed),
  ).toBe("owned-user-é🔐");
  expect(() =>
    cipher.open("another", id, "sandbox", record.id, "username", sealed),
  ).toThrow();
  expect(() =>
    cipher.open("owned", id, "production", record.id, "username", sealed),
  ).toThrow();
  expect(() =>
    cipher.open("owned", id, "sandbox", record.id, "secret", sealed),
  ).toThrow();
});

it.each([
  ["bearer", "secret", "short"],
  ["basic", "secret", "short"],
  ["basic", "username", "short"],
  ["basic", "username", "invalid:user"],
  ["bearer", "secret", "provider\ncredential"],
  ["header", "secret", "provider\rcredential"],
  ["api_key", "secret", "provider\0credential"],
  ["bearer", "secret", "provider🔐credential"],
  ["header", "secret", "providerécredential"],
  ["api_key", "secret", "provider\x7fcredential"],
  ["bearer", "secret", "provider\x01credential"],
] as const)("rejects new and retained invalid %s %s credentials", async (auth, slot, invalidValue) => {
  const s = setup();
  const change = settings();
  change.configuration.auth_type = auth;
  change.credentials = {secret, ...(auth === "basic" ? {username: "owned-user"} : {})};
  change.credentials[slot] = invalidValue;
  expect((await s.request("PUT", change)).statusCode).toBe(422);
  expect(s.workspace.integrations).toHaveLength(0);
  change.credentials[slot] = slot === "secret" ? secret : "owned-user";
  expect((await s.request("PUT", change)).statusCode).toBe(201);
  const record = s.workspace.integrations[0]!;
  const document = managedConnectionDocument(record);
  document.credentials[slot] = {sealed: new ManagedConnectionCredentials(s.key).seal(
    "owned", id, "sandbox", record.id, slot, invalidValue,
  )};
  record.configuration = canonicalJson(document);
  change.expected_revision = record.revision;
  delete change.credentials;
  expect((await s.request("PUT", change)).statusCode).toBe(422);
  expect(s.workspace.integrations).toHaveLength(1);
});

it("revalidates retained Basic passwords when changing to header authentication", async () => {
  const s = setup(), change = settings();
  change.configuration.auth_type = "basic";
  change.credentials = {secret: "line-one\nline-two", username: "owned-user"};
  expect((await s.request("PUT", change)).statusCode).toBe(201);
  change.configuration.auth_type = "bearer";
  change.expected_revision = 1;
  delete change.credentials;
  expect((await s.request("PUT", change)).statusCode).toBe(422);
});

it("validates retained server references before accepting a managed revision", async () => {
  const s = setup(), change = settings();
  change.registered_revision = id + ".registered";
  delete change.credentials;
  const service = new ManagedConnections(s.control, new ManagedConnectionCredentials(s.key), () => ({
    capability, configuration: change.configuration, revision: change.registered_revision!,
    credentials: {secret: {reference: "CONNECTOR_PROVIDER", revision: change.registered_revision!}},
    resolveCredential: () => "short",
  }));
  await expect(service.save(s.actor, id, capability.id, capability.contract_version, change))
    .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  expect(s.workspace.integrations).toHaveLength(0);
});

it("round-trips bounded fractional timeouts without changing authored contracts", async () => {
  const s = setup(),
    change = settings();
  change.configuration.timeout_seconds = 0.25;
  expect((await s.request("PUT", change)).statusCode).toBe(201);
  const result = await s.request("GET");
  expect(result.statusCode).toBe(200);
  expect(result.json().configuration.timeout_seconds).toBe(0.25);
  expect(s.workspace.integrations[0]!.capability).toBe(
    canonicalJson(capability, false),
  );
});

it("rejects disclosure of retained and historical credentials through public settings", async () => {
  const s = setup();
  expect((await s.request("PUT", settings())).statusCode).toBe(201);
  const leaked = settings();
  leaked.expected_revision = 1;
  delete leaked.credentials;
  leaked.configuration.name = secret;
  expect((await s.request("PUT", leaked)).statusCode).toBe(422);
  const rotated = settings();
  rotated.expected_revision = 1;
  rotated.credentials = { secret: "owned-rotated-credential-000002" };
  expect((await s.request("PUT", rotated)).statusCode).toBe(201);
  leaked.expected_revision = 2;
  expect((await s.request("PUT", leaked)).statusCode).toBe(422);
  expect(s.workspace.integrations).toHaveLength(2);
  expect((await s.request("GET")).body).not.toContain(secret);
});

it.each(["path", "base_url"] as const)(
  "rejects percent-encoded submitted, retained and historical credentials in %s",
  async (field) => {
    const s = setup();
    expect((await s.request("PUT", settings())).statusCode).toBe(201);
    const rotated = settings();
    rotated.expected_revision = 1;
    rotated.credentials = {secret: "owned-rotated-credential-000002"};
    expect((await s.request("PUT", rotated)).statusCode).toBe(201);
    for (const credential of [secret, rotated.credentials.secret!]) {
      const change = settings();
      change.expected_revision = 2;
      delete change.credentials;
      change.configuration[field] = (field === "path" ? "/status/" : "https://example.com/") +
        credential.replace("-", "%2d");
      const response = await s.request("PUT", change);
      expect(response.statusCode).toBe(422);
      expect(response.json().error).toBe("SECRET_PAYLOAD");
    }
    const submitted = settings();
    submitted.expected_revision = 2;
    submitted.credentials = {secret: "owned-submitted-credential-000003"};
    submitted.configuration[field] = (field === "path" ? "/status/" : "https://example.com/") +
      submitted.credentials.secret!.replace("-", "%2D");
    const response = await s.request("PUT", submitted);
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe("SECRET_PAYLOAD");
    expect(s.workspace.integrations).toHaveLength(2);
  },
);

it("rejects malformed URL escapes without affecting ordinary percent text in public names", async () => {
  const s = setup();
  for (const field of ["path", "base_url"] as const) {
    for (const escaped of ["%", "%2G", "%FF", "%E0%A4"]) {
      const change = settings();
      change.configuration[field] = (field === "path" ? "/status/" : "https://example.com/") + escaped;
      const response = await s.request("PUT", change);
      expect(response.statusCode).toBe(422);
      expect(response.json().error).toBe("INVALID_MANAGED_CONNECTION");
      expect(s.workspace.integrations).toHaveLength(0);
    }
  }
  const change = settings();
  change.configuration.name = "Status 100% complete";
  change.configuration.path = "/status/%e2%9c%93/%25literal/%2fpart/a+b";
  change.configuration.base_url = "https://example.com/api/%25prefix";
  const saved = await s.request("PUT", change);
  expect(saved.statusCode).toBe(201);
  expect(saved.json().configuration).toEqual(change.configuration);
  expect((await s.request("GET")).json().configuration).toEqual(change.configuration);
});

it.each(["account%2Did", "account%5Fid", "%61ccount"] as const)(
  "rejects raw path slot %s even when its decoded contract name is valid",
  async (slot) => {
    const s = setup();
    const change = settings();
    change.configuration.path = "/status/{" + slot + "}";
    change.configuration.path_parameters = {[slot]: "identifier"};
    change.configuration.query_parameters = {};
    const response = await s.request("PUT", change);
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toBe("INVALID_MANAGED_CONNECTION");
    expect(s.workspace.integrations).toHaveLength(0);
  },
);

it("preserves valid raw protected-executor slots, including repeated mixed-case names", async () => {
  const s = setup();
  const change = settings();
  change.configuration.path = "/status/{Account-id}/{Account-id}";
  change.configuration.path_parameters = {"Account-id": "identifier"};
  change.configuration.query_parameters = {};
  const response = await s.request("PUT", change);
  expect(response.statusCode).toBe(201);
  expect(response.json().configuration).toEqual(change.configuration);
});

function registeredSource(classifier: "scope" | "registration") {
  const registration: ManagedConnectionRegistration = {
    capability, configuration: settings().configuration, revision: "owned.registered.r1",
    credentials: {secret: {reference: "CONNECTOR_PROVIDER", revision: "owned.registered.r1"}},
    ...(classifier === "registration" ? {isCredential: (value: string) => value.includes(secret)} : {}),
  };
  const operationRuns: NonNullable<LocalPlatformOptions["operationRuns"]> = {
    run: async () => { throw new Error("No execution"); },
    policy: async () => { throw new Error("No execution"); },
    connectionConfiguration: () => registration,
    ...(classifier === "scope" ? {
      isConnectionCredential: (value: string, tenant: string, app: string) =>
        tenant === "owned" && app === id && value.includes(secret),
    } : {}),
  };
  return {registration, operationRuns};
}

it.each(["scope", "registration"] as const)(
  "screens source-only registered settings for viewers through the %s classifier without workspace reads",
  async (classifier) => {
    for (const field of ["name", "base_url", "path", "mapping"] as const) {
      const {registration, operationRuns} = registeredSource(classifier);
      const s = setup({operationRuns});
      s.workspace.drafts = [];
      const workspace = vi.spyOn(s.control.options.repository, "workspace")
        .mockRejectedValue(new Error("GET must remain bounded"));
      const read = vi.spyOn(s.control.options.repository, "managedConnection");
      const original = structuredClone(registration.configuration);
      const initial = await s.request("GET", undefined, "viewer");
      expect(initial.statusCode).toBe(200);
      expect(initial.json().editable).toBe(false);
      const escaped = secret.replace("-", "%2D");
      if (field === "mapping") registration.configuration.query_parameters = {[secret]: "identifier"};
      else registration.configuration[field] = field === "name" ? secret :
        (field === "base_url" ? "https://example.com/" : "/status/") + escaped;
      const blocked = await s.request("GET", undefined, "viewer");
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json()).toEqual({error: "SECRET_PAYLOAD"});
      expect(blocked.body).not.toContain(secret);
      expect(blocked.body).not.toContain(escaped);
      registration.configuration = original;
      expect((await s.request("GET", undefined, "other")).statusCode).toBe(404);
      expect(read).toHaveBeenCalledTimes(3);
      expect(workspace).not.toHaveBeenCalled();
    }
  },
);

it("screens active registered settings even when a clean pending revision overrides configuration", async () => {
  const {registration, operationRuns} = registeredSource("scope");
  const s = setup({operationRuns});
  const change = settings();
  change.registered_revision = registration.revision;
  expect((await s.request("PUT", change)).statusCode).toBe(201);
  registration.configuration.path = "/status/" + secret.replace("-", "%2d");
  const workspace = vi.spyOn(s.control.options.repository, "workspace")
    .mockRejectedValue(new Error("GET must remain bounded"));
  const response = await s.request("GET", undefined, "viewer");
  expect(response.statusCode).toBe(422);
  expect(response.json()).toEqual({error: "SECRET_PAYLOAD"});
  expect(response.body).not.toContain(secret);
  expect(workspace).not.toHaveBeenCalled();
});

it("rejects another pending action's current and historical same-app credentials in public settings", async () => {
  const s = setup();
  const other = parseCapability({
    ...capability, id: "fixture.other",
    execution: {kind: "generic_operation", operation_id: "fixture.other", operation_version: "1.0"},
  });
  s.workspace.drafts[0]!.capabilities = canonicalJson([capability, other]);
  expect((await s.request("PUT", settings())).statusCode).toBe(201);
  const rotated = {...settings(), expected_revision: 1, credentials: {secret: "rotated-pending-credential-000002"}};
  expect((await s.request("PUT", rotated)).statusCode).toBe(201);
  const request = (change: ManagedConnectionChange) => s.app.inject({
    method: "PUT", url: route.replace("fixture.status", other.id),
    headers: {authorization: "Bearer admin"}, payload: change,
  });
  const candidate = {
    ...settings(), capability_digest: digest(other),
    credentials: {secret: "other-pending-credential-000003"},
  };
  for (const credential of [secret, rotated.credentials.secret]) {
    for (const field of ["name", "path", "auth_header"] as const) {
      const change = structuredClone(candidate);
      change.configuration[field] = field === "path" ? "/status/" + credential : "Public-" + credential;
      const response = await request(change);
      expect(response.statusCode).toBe(422);
      expect(response.json().error).toBe("SECRET_PAYLOAD");
      expect(s.workspace.integrations).toHaveLength(2);
    }
  }
  expect((await request(candidate)).statusCode).toBe(201);
});

it.each([
  "https://example.com", "https://example.com/",
  "https://example.com:443/", "https://EXAMPLE.com:443",
])("installs only an explicitly approved immutable revision for %s and retains protected execution boundaries", async (origin) => {
  const s = setup();
  const saved = (
    await s.request("PUT", settings())
  ).json<ManagedConnectionView>();
  const binding: HttpOperationConnection["bindings"][number] = {
    tenant_id: "owned",
    capability_id: capability.id,
    version: capability.contract_version,
    capability_digest: fingerprint,
    integration_revision: id + ".r1",
    connector: parseConnector({
      name: "Approved",
      base_url: "https://example.com",
      auth_type: "none",
    }),
    egress: { origin, addresses: ["93.184.216.34"] },
    transport: { method: "POST", path: "/original", read_only: true },
    success_contract: "Owned fixture returns a bounded state",
  };
  const configuration: HttpOperationsConfiguration = {
    schema_version: 1,
    secret_references: [],
    connections: [
      {
        tenant_id: "owned",
        application_id: id,
        revision: id + ".r1",
        permission: "fixture.read",
        approved_at: 2000000000,
        expires_at: 2000003600,
        capabilities: [capability],
        bindings: [binding],
        admission: {
          tenant_id: "owned",
          application_id: id,
          permission: "fixture.read",
          admission_public_key_environment: "OWNED_PUBLIC_KEY",
          subject_key_environment: "OWNED_MAPPING_KEY",
          admission_issuer: "https://owned-admission.invalid",
          admission_audience: "owned-fixture",
          channels: ["ussd"],
          subject_prefix: "servinexa.subject.v1",
          subject_namespace: ["owned-fixture"],
          claim_bindings: {},
        },
      },
    ],
  };
  const absent = await approvedManagedHttpOperations(s.control, configuration);
  expect(absent.bindings.size).toBe(0);
  configuration.managed_revisions = [
    {
      tenant_id: "owned",
      application_id: id,
      integration_id: saved.history[0]!.id,
    },
  ];
  const approved = await approvedManagedHttpOperations(
    s.control,
    configuration,
  );
  const installed = approved.bindings.get(JSON.stringify(["owned", id]))![0]!;
  expect(installed.transport).toEqual({
    method: "GET",
    path: "/status",
  });
  expect(installed.egress).toEqual(binding.egress);
  expect(installed.success_contract).toBe(binding.success_contract);
  expect(
    approved.secrets.resolve(
      "owned",
      id + ".r1",
      installed.connector.auth_secret!,
    ),
  ).toBe(secret);
  expect(approved.isCredential("Bearer " + secret, "owned", id)).toBe(true);
  expect(approved.isCredential("Bearer " + secret, "another", id)).toBe(false);
  expect(approved.isCredential("Bearer " + secret, "owned", "c".repeat(32))).toBe(false);
  expect(() =>
    approved.secrets.resolve(
      "another",
      id + ".r1",
      installed.connector.auth_secret!,
    ),
  ).toThrow();
  expect(binding.transport!.path).toBe("/original");
  for (const otherOrigin of ["https://different.example", "https://example.com:444"]) {
    configuration.connections[0]!.bindings = [
      {
        ...binding,
        egress: {
          origin: otherOrigin,
          addresses: ["93.184.216.34"],
        },
      },
    ];
    await expect(
      approvedManagedHttpOperations(s.control, configuration),
    ).rejects.toThrow("MANAGED_CONNECTION_APPROVAL_INVALID");
  }
  configuration.connections[0]!.bindings = [binding];
  const short = settings();
  short.expected_revision = saved.revision;
  short.configuration.auth_type = "basic";
  short.credentials = { secret, username: "owned-user" };
  const next = (await s.request("PUT", short)).json<ManagedConnectionView>();
  configuration.managed_revisions[0]!.integration_id = next.history[0]!.id;
  const shortCredentials = await approvedManagedHttpOperations(
    s.control,
    configuration,
  );
  expect(shortCredentials.isCredential("fixture.status", "owned", id)).toBe(false);
  expect(shortCredentials.isCredential("customer-42", "owned", id)).toBe(false);
  const selected = s.workspace.integrations[0]!;
  const validDocument = selected.configuration;
  const legacyShort = managedConnectionDocument(selected);
  legacyShort.credentials.username = {sealed: new ManagedConnectionCredentials(s.key).seal(
    "owned", id, "sandbox", selected.id, "username", "u",
  )};
  selected.configuration = canonicalJson(legacyShort);
  // Exercise private classification independently of current approval admission rules.
  const managedConnectionValidationOriginal = managedConnectionValidation.validateManagedCredential;
  const validator = vi.spyOn(managedConnectionValidation, "validateManagedCredential")
    .mockImplementation((auth, slot, value) => {
      if (slot !== "username" || value !== "u")
        managedConnectionValidationOriginal(auth, slot, value);
    });
  const legacyCredentials = await approvedManagedHttpOperations(s.control, configuration);
  validator.mockRestore();
  expect(legacyCredentials.isCredential("u", "owned", id)).toBe(true);
  expect(legacyCredentials.isCredential("customer-42", "owned", id)).toBe(false);
  expect(legacyCredentials.isCredential("u", "another", id)).toBe(false);
  selected.configuration = validDocument;
  binding.context_headers = {"x-verified-subject": "subject"};
  binding.request_proof = {
    profile: "ed25519_request_jwt_v1", header: "x-request-proof",
    private_key_reference: "CONNECTOR_PROOF", key_id: "owned", issuer: "owned",
    audience: "https://example.com", claims: {},
  };
  for (const header of ["Accept-Encoding", "X-Servinexa-Invocation-Id", "X-Verified-Subject", "X-Request-Proof"]) {
    const legacy = managedConnectionDocument({...selected, configuration: validDocument});
    legacy.configuration.auth_type = "header";
    legacy.configuration.auth_header = header;
    selected.configuration = canonicalJson(legacy);
    await expect(approvedManagedHttpOperations(s.control, configuration))
      .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  }
  selected.configuration = validDocument;
  const operatorConnector = binding.connector;
  for (const [source, auth, header, protectedHeader] of [
    ["headers", "header", "x-OPERATOR-route", "X-Operator-Route"],
    ["header_secrets", "api_key", "x-operator-TOKEN", "X-Operator-Token"],
    ["header_secrets", "bearer", "X-Unused-Header", "AUTHORIZATION"],
    ["header_secrets", "basic", "X-Unused-Header", "AUTHORIZATION"],
  ] as const) {
    binding.connector = parseConnector({
      ...operatorConnector,
      headers: source === "headers" ? {[protectedHeader]: "operator-owned-route"} : {},
      header_secrets: source === "header_secrets" ? {[protectedHeader]: "CONNECTOR_OPERATOR"} : {},
    });
    const legacy = managedConnectionDocument({...selected, configuration: validDocument});
    legacy.configuration.auth_type = auth;
    legacy.configuration.auth_header = header;
    selected.configuration = canonicalJson(legacy);
    await expect(approvedManagedHttpOperations(s.control, configuration))
      .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  }
  binding.connector = operatorConnector;
  selected.configuration = validDocument;
  delete binding.context_headers;
  delete binding.request_proof;
  binding.xml_root = "Lookup";
  for (const xmlMethod of ["GET", "POST"] as const) {
    const legacy = managedConnectionDocument({...selected, configuration: validDocument});
    legacy.configuration.method = xmlMethod;
    legacy.configuration.query_parameters = xmlMethod === "GET" ? {identifier: "identifier"} : {};
    legacy.configuration.body_parameters = xmlMethod === "POST" ? {"invalid/name": "identifier"} : {};
    selected.configuration = canonicalJson(legacy);
    await expect(approvedManagedHttpOperations(s.control, configuration))
      .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  }
  delete binding.xml_root;
  selected.configuration = validDocument;
  for (const [auth, slot, value] of [
    ["basic", "secret", "short"],
    ["basic", "username", "invalid:user"],
    ["bearer", "secret", "provider\ncredential"],
  ] as const) {
    const legacy = managedConnectionDocument({...selected, configuration: validDocument});
    legacy.configuration.auth_type = auth;
    legacy.credentials[slot] = {sealed: new ManagedConnectionCredentials(s.key).seal(
      "owned", id, "sandbox", selected.id, slot, value,
    )};
    selected.configuration = canonicalJson(legacy);
    await expect(approvedManagedHttpOperations(s.control, configuration)).rejects.toMatchObject({status: 422});
  }
  selected.configuration = validDocument;
  for (const state of ["archived", "offboarded"] as const) {
    s.workspace.app.status = state === "archived" ? "archived" : "active";
    if (state === "offboarded")
      s.workspace.app.offboarding = {
        requested_at: 1, requested_by: "developer", reason: "Owned fixture", credentials_revoked_at: 1,
      };
    const stale = await approvedManagedHttpOperations(s.control, configuration);
    expect(stale.staleApprovals.get(JSON.stringify(["owned", id]))).toBe("MANAGED_CONNECTION_APPROVAL_STALE");
    expect(stale.bindings.size).toBe(0);
    expect(stale.revisions.size).toBe(0);
  }
});

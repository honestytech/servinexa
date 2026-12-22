import {
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  createHash,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import {
  digest,
  canonicalJson,
  parseCapability,
  parseJson,
  type CapabilityVersion,
  type ExperienceDocument,
  type ManagedConnectionChange,
  type OperationRunView,
  type ConnectIntegration,
  type StudioVersion,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { createConfiguredHttpOperations } from "../../apps/api/src/bootstrap/configured-http-operations.js";
import { parseConnector } from "../../apps/api/src/application/connectors.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import type { HttpOperationsConfiguration } from "../../apps/api/src/config/http-operations.js";
import { controlFor, controlSystem } from "../control/support.js";
import { ManagedConnections } from "../../apps/api/src/application/managed-connections.js";
import { ManagedConnectionCredentials } from "../../apps/api/src/infrastructure/managed-connection-credentials.js";
import { approvedManagedHttpOperations, deferredManagedHttpOperations } from "../../apps/api/src/bootstrap/managed-http-operations.js";
import { ApplicationOffboarding } from "../../apps/api/src/infrastructure/application-offboarding.js";
import { managedConnectionDocument } from "../../apps/api/src/application/managed-connections.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { PrivateJournalValues } from "../../apps/api/src/infrastructure/private-invocation-journal.js";
import { retainedJournalFallback } from "../../apps/api/src/infrastructure/non-retaining-journal.js";
import { PostgresSandboxHttpStore } from "../../apps/api/src/infrastructure/sandbox-http-store.js";
import {
  capabilityContractMetadata,
} from "../../apps/api/src/infrastructure/managed-connection-read-schema.js";
import { createRentTenantOperationRuns } from "../../apps/api/src/integrations/rent-tenant/bootstrap.js";
import { createLegacyRentTenantOperationRuns } from "../../apps/api/src/integrations/rent-tenant/legacy.js";
import { rentTenantConfiguration } from "../../apps/api/src/integrations/rent-tenant/configuration.js";
import { rentTenantCapabilities } from "../../apps/api/src/integrations/rent-tenant/contracts.js";
import { contractNativeRentBindings } from "../control/contract-native-rent-provider.js";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const close of cleanup.splice(0).reverse()) await close();
});

it("durably saves tenant connection revisions with atomic conflicts, encrypted credentials and audit history", async () => {
  const system = await controlSystem();
  cleanup.push(async () => { await system.app.close(); await system.pool.end(); });
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const app = await system.control.createApplication(actor, "Owned connection", "", "sandbox");
  const document = JSON.parse(readFileSync("demos/rent-service.studio.json", "utf8")) as ExperienceDocument;
  await system.control.saveDraft(actor, app.id, { ...document, title: "Owned", base_version: 0 });
  const capability = (parseJson(document.capabilities) as unknown[]).map(parseCapability)
    .find((item) => item.id === "rent.tenant.leases")!;
  const service = new ManagedConnections(system.control, new ManagedConnectionCredentials(system.key));
  const replacement = controlFor(system.pool, Buffer.from(system.key));
  cleanup.push(() => replacement.app.close());
  const restarted = new ManagedConnections(replacement.control, new ManagedConnectionCredentials(system.key));
  const password = "owned-postgres-connection-secret";
  const change: ManagedConnectionChange = {
    capability_digest: digest(capability), environment: "sandbox", expected_revision: 0, registered_revision: null,
    configuration: {
      name: "Owned rental API", base_url: "https://example.com", method: "GET", path: "/leases",
      auth_type: "bearer", auth_header: "Authorization", auth_location: "header", timeout_seconds: 4,
      path_parameters: {}, query_parameters: { cursor: "cursor", page_size: "page_size" },
      body_parameters: {}, output_parameters: { items: "/items", next_cursor: "/next_cursor", cleared_code: "/cleared_code" },
    },
    credentials: { secret: password },
  };
  const results = await Promise.allSettled([
    service.save(actor, app.id, capability.id, capability.contract_version, change),
    restarted.save(actor, app.id, capability.id, capability.contract_version, change),
  ]);
  expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  const conflict = results.find((item) => item.status === "rejected") as PromiseRejectedResult;
  expect(conflict.reason).toMatchObject({ status: 409, code: "MANAGED_CONNECTION_CONFLICT" });
  const reloaded = await restarted.get(actor, app.id, capability.id, capability.contract_version, digest(capability));
  expect(reloaded).toMatchObject({ revision: 1, state: "pending_activation", credentials: { secret: true, username: false } });
  expect(JSON.stringify(reloaded)).not.toContain(password);
  const second = { ...change, expected_revision: reloaded.revision, configuration: { ...change.configuration, path: "/leases-v2" } };
  delete second.credentials;
  await restarted.save(actor, app.id, capability.id, capability.contract_version, second);
  const records = (await system.pool.query<{ document: string }>(
    "SELECT document FROM connect_integrations WHERE application_id=$1", [app.id],
  )).rows;
  expect(records).toHaveLength(2);
  expect(JSON.stringify(records)).not.toContain(password);
  const audit = await system.control.collection(actor, app.id, "audit", 0, 100);
  expect(audit.items.filter((item) => item.action === "connection.revision.saved")).toHaveLength(2);
  expect((await system.control.collection(actor, app.id, "versions", 0, 10)).total).toBe(0);
  expect((await system.control.collection(actor, app.id, "bindings", 0, 10)).total).toBe(0);
  const clock = () => Math.floor(Date.now() / 1000);
  const publicKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
  const configuration: HttpOperationsConfiguration = {
    schema_version: 1, secret_references: [],
    managed_revisions: [{ tenant_id: actor.tenant_id!, application_id: app.id, integration_id: reloaded.history[0]!.id }],
    connections: [{
      tenant_id: actor.tenant_id!, application_id: app.id, revision: app.id + ".approved1", permission: "owned.read",
      approved_at: clock() - 1, expires_at: clock() + 3600,
      capabilities: [capability],
      bindings: [{
        tenant_id: actor.tenant_id!, capability_id: capability.id, version: capability.contract_version,
        integration_revision: app.id + ".approved1", capability_digest: digest(capability),
        connector: parseConnector({ name: "Approved", base_url: "https://example.com", auth_type: "none" }),
        transport: { method: "GET", path: "/previous" },
        egress: { origin: "https://example.com:443/", addresses: ["93.184.216.34"] },
        success_contract: "The owned provider returns the reviewed rental contract",
        query_parameters: change.configuration.query_parameters,
        output_parameters: change.configuration.output_parameters,
      }],
      admission: {
        tenant_id: actor.tenant_id!, application_id: app.id, permission: "owned.read",
        admission_issuer: "https://owned-admission.invalid", admission_audience: "owned-status",
        admission_public_key_environment: "OWNED_PUBLIC_KEY", subject_key_environment: "OWNED_MAPPING_KEY",
        channels: ["ussd"], subject_prefix: "servinexa.subject.v1", subject_namespace: ["owned"], claim_bindings: {},
      },
    }],
  };
  const installed = createConfiguredHttpOperations({
    control: system.control, journal: new PostgresInvocationJournal(system.pool), key: system.key, clock,
    configuration, environment: { OWNED_PUBLIC_KEY: publicKey, OWNED_MAPPING_KEY: randomBytes(32).toString("hex") },
    managed: await approvedManagedHttpOperations(system.control, configuration),
  });
  expect((await installed.policy({ ...actor, development: false }, app.id)).enabled).toBe(true);
  const installedService = new ManagedConnections(system.control, new ManagedConnectionCredentials(system.key), installed.connectionConfiguration);
  const installedView = await installedService.get(actor, app.id, capability.id, capability.contract_version, digest(capability));
  expect(installedView.state).toBe("pending_activation");
  expect(installedView.active_configuration!.path).toBe("/leases");
  expect(installedView.configuration!.path).toBe("/leases-v2");
  expect(JSON.stringify(installedView)).not.toContain(password);
  const offboarding = new ApplicationOffboarding(system.pool, system.control, clock, async () => {});
  const offboarded = await offboarding.offboard(actor, app.id, {
    confirmation_name: app.name, reason: "Owned acceptance fixture completed", revoke_credentials: true,
  });
  expect(offboarded.offboarding!.credentials_revoked_at).not.toBeNull();
  await system.control.workspace(actor, app.id, (workspace) => {
    expect(workspace.integrations.every((record) =>
      Object.keys(managedConnectionDocument(record).credentials).length === 0,
    )).toBe(true);
    expect(workspace.integrations).toHaveLength(2);
  });
  const stale = await approvedManagedHttpOperations(system.control, configuration);
  expect(stale.staleApprovals.get(JSON.stringify([actor.tenant_id, app.id]))).toBe("MANAGED_CONNECTION_APPROVAL_STALE");
  const unaffected = await system.control.createApplication(actor, "Unaffected scope", "", "sandbox");
  const secondConnection = structuredClone(configuration.connections[0]!);
  secondConnection.application_id = unaffected.id;
  secondConnection.revision = unaffected.id + ".approved1";
  secondConnection.admission.application_id = unaffected.id;
  secondConnection.bindings.forEach((binding) => { binding.integration_revision = secondConnection.revision; });
  configuration.connections.push(secondConnection);
  const restartedOperations = createConfiguredHttpOperations({
    control: system.control, journal: new PostgresInvocationJournal(system.pool), key: system.key, clock,
    configuration, environment: { OWNED_PUBLIC_KEY: publicKey, OWNED_MAPPING_KEY: randomBytes(32).toString("hex") },
    managed: await approvedManagedHttpOperations(system.control, configuration),
  });
  await expect(restartedOperations.policy({...actor, development: false}, app.id))
    .rejects.toMatchObject({status: 503, code: "MANAGED_CONNECTION_APPROVAL_STALE"});
  expect(() => restartedOperations.connectionConfiguration!(actor.tenant_id!, app.id, capability.id, capability.contract_version))
    .toThrow("MANAGED_CONNECTION_APPROVAL_STALE");
  expect((await restartedOperations.policy({...actor, development: false}, unaffected.id)).enabled).toBe(true);
  configuration.connections.pop();
  const entirelyStale = createConfiguredHttpOperations({
    control: system.control, journal: new PostgresInvocationJournal(system.pool), key: system.key, clock,
    configuration, environment: {}, managed: stale,
  });
  await expect(entirelyStale.policy({...actor, development: false}, app.id))
    .rejects.toMatchObject({code: "MANAGED_CONNECTION_APPROVAL_STALE"});
});

it("reads bounded exact managed history without write locks and keeps HTTP picker/workflow limits independent", async () => {
  const system = await controlSystem();
  cleanup.push(async () => { await system.app.close(); await system.pool.end(); });
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const app = await system.control.createApplication(actor, "Bounded connections", "", "sandbox");
  const document = JSON.parse(readFileSync("demos/rent-service.studio.json", "utf8")) as ExperienceDocument;
  await system.control.saveDraft(actor, app.id, {...document, title: "Bounded", base_version: 0});
  const capability = (parseJson(document.capabilities) as unknown[]).map(parseCapability)
    .find((item) => item.id === "rent.tenant.leases")!;
  const service = new ManagedConnections(system.control, new ManagedConnectionCredentials(system.key));
  const configuration: ManagedConnectionChange["configuration"] = {
    name: "Bounded", base_url: "https://example.com", method: "GET", path: "/leases",
    auth_type: "none", auth_header: "Authorization", auth_location: "header", timeout_seconds: 4,
    path_parameters: {}, query_parameters: {cursor: "cursor", page_size: "page_size"},
    body_parameters: {}, output_parameters: {items: "/items", next_cursor: "/next_cursor", cleared_code: "/cleared_code"},
  };
  await service.save(actor, app.id, capability.id, capability.contract_version, {
    capability_digest: digest(capability), environment: "sandbox", expected_revision: 0,
    registered_revision: null, configuration,
  });

  const original = (await system.control.options.repository.managedRevision!(
    actor.tenant_id!, app.id, (await service.get(actor, app.id, capability.id, capability.contract_version, digest(capability))).history[0]!.id,
  ))!;
  for (let revision = 2; revision <= 132; revision++) {
    const record = {...original, id: randomBytes(16).toString("hex"), revision};
    await system.pool.query("INSERT INTO connect_integrations(id,application_id,document) VALUES($1,$2,$3)",
      [record.id, app.id, JSON.stringify(record)]);
    await system.pool.query(
      "INSERT INTO studio_capability_contracts SELECT * FROM json_populate_recordset(NULL::studio_capability_contracts,$1::json)",
      [JSON.stringify(capabilityContractMetadata(app.id, "integrations", record))],
    );
  }
  await system.pool.query("ANALYZE studio_capability_contracts");
  const plan = await system.pool.query(
    `EXPLAIN (FORMAT JSON) SELECT source_id FROM studio_capability_contracts
     WHERE application_id=$1 AND source_kind='managed'
       AND capability_id=$2 AND contract_version=$3
     ORDER BY revision DESC,source_id DESC LIMIT 10`,
    [app.id, capability.id, capability.contract_version],
  );
  expect(JSON.stringify(plan.rows)).toContain("connect_managed_contract_revisions");
  const client = await system.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT id FROM studio_applications WHERE id=$1 FOR UPDATE", [app.id]);
    const timer = AbortSignal.timeout(2000);
    const view = await Promise.race([
      service.get(actor, app.id, capability.id, capability.contract_version, digest(capability)),
      new Promise<never>((_, reject) => timer.addEventListener("abort", () => reject(new Error("Managed GET waited for workspace write lock")), {once: true})),
    ]);
    expect(view.revision).toBe(132);
    expect(view.history).toHaveLength(10);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  const httpCapability = parseCapability({...capability, execution: {kind: "http", method: "GET", path: "/leases", integration_revision: "fixture"}});
  const http: ConnectIntegration = {...original, id: randomBytes(16).toString("hex"), revision: 1, mode: "http", capability: canonicalJson(httpCapability)};
  const mock: ConnectIntegration = {...http, id: randomBytes(16).toString("hex"), revision: 2, mode: "mock"};
  const httpNext: ConnectIntegration = {...http, id: randomBytes(16).toString("hex"), revision: 3};
  for (const record of [http, mock, httpNext])
    await system.pool.query("INSERT INTO connect_integrations(id,application_id,document) VALUES($1,$2,$3)",
      [record.id, app.id, JSON.stringify(record)]);
  const first = await system.control.collection(actor, app.id, "integrations", 0, 1, {mode: "http"});
  const next = await system.control.collection(actor, app.id, "integrations", 1, 1, {mode: "http"});
  expect(first).toMatchObject({total: 2, offset: 0, limit: 1, items: [{id: httpNext.id}]});
  expect(next).toMatchObject({total: 2, offset: 1, limit: 1, items: [{id: http.id}]});
  expect((await system.control.collection(actor, app.id, "integrations", 0, 10)).total).toBe(3);
  const draft = (await system.control.collection(actor, app.id, "drafts", 0, 1)).items[0]!;
  const version: StudioVersion = {
    ...document, id: randomBytes(16).toString("hex"), version: 1, draft_id: draft.id, published_at: 1,
    published_by: actor.actor_id, fingerprint: digest(document),
    capabilities: canonicalJson([httpCapability]), api_connections: {[`${capability.id}:${capability.contract_version}`]: http.id},
  };
  await system.pool.query("INSERT INTO studio_versions(id,application_id,version,draft_id,document) VALUES($1,$2,1,$3,$4)",
    [version.id, app.id, draft.id, JSON.stringify(version)]);
  const store = new PostgresSandboxHttpStore(system.pool, randomBytes(32), () => 1, async () => {});
  const scope = {actor: {...actor, development: false, session_expires_at: 100}, app: app.id, integration: http.id};
  const workflow = await store.workflow(scope, version.id);
  expect(workflow.integrations.map((record) => record.id)).toEqual([http.id]);
  const conflictCapability = parseCapability({...capability, description: "Different contract using the same version"});
  const conflictDocument = {...managedConnectionDocument(original), capability_digest: digest(conflictCapability)};
  const oldConflict = {
    ...original, id: randomBytes(16).toString("hex"), revision: 0,
    capability: canonicalJson(conflictCapability), configuration: canonicalJson(conflictDocument),
  };
  await system.pool.query("INSERT INTO connect_integrations(id,application_id,document) VALUES($1,$2,$3)",
    [oldConflict.id, app.id, JSON.stringify(oldConflict)]);
  await system.pool.query(
    "INSERT INTO studio_capability_contracts SELECT * FROM json_populate_recordset(NULL::studio_capability_contracts,$1::json)",
    [JSON.stringify(capabilityContractMetadata(app.id, "integrations", oldConflict))],
  );
  await expect(service.get(actor, app.id, capability.id, capability.contract_version, digest(capability)))
    .rejects.toMatchObject({status: 409, code: "MANAGED_CONNECTION_VERSION_REQUIRED"});
  await expect(service.get({...actor, tenant_id: "another"}, app.id, capability.id, capability.contract_version, digest(capability)))
    .rejects.toMatchObject({status: 404});
});

it.each(["production", "development"])(
  "rejects fixture HTTP bindings in %s before either provider is called",
  async (environment) => {
    const fixture = await setup();
    vi.stubEnv("NODE_ENV", environment);
    expect(fixture.operations).toThrow("FIXTURE_OPERATION_BINDING_FORBIDDEN");
    expect(fixture.counts).toEqual([0, 0]);
  },
);

it.each(["integer", "number", "boolean"] as const)(
  "rejects protected %s inputs instead of permitting numeric or boolean echoes",
  async (type) => {
    const fixture = await setup();
    const connection = fixture.configuration.connections[0]!;
    const capability = connection.capabilities[0]!;
    capability.inputs.properties.identifier =
      type === "boolean" ? { type } : { type, minimum: 0, maximum: 999999 };
    const binding = connection.bindings[0]!;
    binding.capability_digest = digest(capability);
    binding.sensitive_inputs = ["identifier"];
    expect(fixture.operations).toThrow("InvalidHttpIntegration");
    expect(fixture.counts).toEqual([0, 0]);
  },
);

async function setup(
  postProof = false,
  protectedEcho?: "embedded" | "escaped" | "numeric",
) {
  const system = await controlSystem();
  cleanup.push(async () => {
    await system.app.close();
    await system.pool.end();
  });
  const actor = {
    ...(await system.identity.verify(CONTROL_TOKENS.admin)),
    development: false,
    session_expires_at: Math.floor(Date.now() / 1000) + 3600,
  };
  const pair = generateKeyPairSync("ed25519");
  const outbound = generateKeyPairSync("ed25519");
  const clock = () => Math.floor(Date.now() / 1000);
  const environment: NodeJS.ProcessEnv = {
    OPERATION_PUBLIC_KEY: pair.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
    OPERATION_MAPPING_KEY: randomBytes(32).toString("hex"),
    SERVINEXA_OPERATION_SECRET_REQUEST_SIGNER: outbound.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString(),
  };
  const configuration: HttpOperationsConfiguration = {
    schema_version: 1,
    connections: [],
    secret_references: [],
  };
  const documents: ExperienceDocument[] = [];
  const counts = [0, 0];
  const echoed = [false, false];
  const unavailable = [false, false];
  for (const [index, provider] of ["catalog", "support"].entries()) {
    const app = await system.control.createApplication(
      actor,
      provider,
      "",
      "sandbox",
    );
    const token = randomBytes(32).toString("base64url");
    const variable = "SERVINEXA_OPERATION_SECRET_PROVIDER_" + index;
    environment[variable] = token;
    const subject = createHmac(
      "sha256",
      Buffer.from(environment.OPERATION_MAPPING_KEY!, "hex"),
    )
      .update(
        JSON.stringify([
          "servinexa.subject.v1",
          actor.tenant_id,
          app.id,
          provider,
          "verified_subject_fixture_01",
        ]),
      )
      .digest("base64url");
    const service = createApp();
    service.route({
      method: postProof ? "POST" : "GET",
      url: postProof ? "/records" : "/records/:identifier",
      async handler(request, reply) {
        counts[index]!++;
        if (
          request.headers.authorization !== "Bearer " + token ||
          request.headers["x-verified-subject"] !== subject
        )
          return reply.code(403).send({ error: "FORBIDDEN" });
        if (postProof) {
          const [header, body, signature] = String(
            request.headers["x-request-proof"],
          ).split(".");
          const claims = JSON.parse(
            Buffer.from(body!, "base64url").toString("utf8"),
          );
          if (
            !verify(
              null,
              Buffer.from(header + "." + body),
              outbound.publicKey,
              Buffer.from(signature!, "base64url"),
            ) ||
            claims.sub !== subject ||
            claims.client_id !== provider ||
            claims.method !== "POST" ||
            claims.target !== request.url ||
            claims.aud !== origin ||
            claims.body_sha256 !==
              createHash("sha256")
                .update(JSON.stringify(request.body))
                .digest("hex") ||
            claims.confirmation !== undefined
          )
            return reply.code(403).send({ error: "FORBIDDEN" });
        }
        if (unavailable[index])
          return reply.code(500).send({ error: "UNAVAILABLE" });
        if (protectedEcho && index === 0) {
          if (protectedEcho === "escaped")
            return reply
              .type("application/json")
              .send(
                '{"result":{"status":"Entered code: \\u0031\\u0032\\u0033\\u0034"}}',
              );
          if (protectedEcho === "numeric")
            return reply
              .type("application/json")
              .send('{"result":{"status":1.234e3}}');
          return {
            result: {
              status:
                "Entered code: " +
                (
                  (postProof ? request.body : request.params) as {
                    identifier: string;
                  }
                ).identifier,
            },
          };
        }
        return {
          result: {
            status: echoed[index]
              ? token
              : index === 0
                ? "available"
                : "unknown",
          },
        };
      },
    });
    const origin = await service.listen({ host: "127.0.0.1", port: 0 });
    cleanup.push(() => service.close());
    const source = JSON.parse(
      readFileSync("demos/status-inquiry.mock.json", "utf8"),
    );
    const capability: CapabilityVersion = {
      ...source.capabilities[0],
      id: provider + ".lookup",
      execution: {
        kind: "generic_operation",
        operation_id: provider + ".lookup",
        operation_version: "1.0",
      },
    };
    const permission = provider + ".read";
    if (protectedEcho) {
      source.experience.variables.identifier.sensitivity = "sensitive";
      if (protectedEcho === "numeric") {
        capability.outputs.properties.status = {
          type: "number",
          minimum: 0,
          maximum: 9999999,
        };
        source.experience.variables.status = {
          type: "number",
          minimum: 0,
          maximum: 9999999,
          sensitivity: "public",
          persistence: "conversation",
        };
      } else
        capability.outputs.properties.status = {
          type: "string",
          maxLength: 32,
        };
    }
    source.experience.schema_version = "1.3";
    source.experience.messages.done = "Result: {status}";
    source.experience.capability_refs.lookup.id = capability.id;
    source.experience.nodes.lookup.authorization.permission = permission;
    documents.push({
      definition: JSON.stringify(source.experience),
      capabilities: JSON.stringify([capability]),
      canvas: { positions: {}, names: {} },
    });
    const revision = app.id + ".v1";
    configuration.connections.push({
      tenant_id: actor.tenant_id!,
      application_id: app.id,
      revision,
      permission,
      approved_at: clock() - 1,
      expires_at: clock() + 3600,
      capabilities: [capability],
      bindings: [
        {
          tenant_id: actor.tenant_id!,
          capability_id: capability.id,
          version: capability.contract_version,
          integration_revision: revision,
          capability_digest: digest(capability),
          transport: postProof
            ? { method: "POST", path: "/records", read_only: true }
            : { method: "GET", path: "/records/{identifier}" },
          ...(postProof
            ? {
                request_proof: {
                  profile: "ed25519_request_jwt_v1" as const,
                  header: "x-request-proof",
                  private_key_reference: "CONNECTOR_REQUEST_SIGNER",
                  key_id: "approved-fixture",
                  issuer: "fixture-issuer",
                  audience: origin,
                  claims: { client_id: provider },
                },
              }
            : {}),
          connector: parseConnector({
            base_url: origin,
            auth_type: "bearer",
            auth_secret: "CONNECTOR_PROVIDER",
            timeout_seconds: 2,
          }),
          egress: { origin, addresses: ["127.0.0.1"], local_fixture: true },
          context_headers: { "x-verified-subject": "subject" },
          ...(postProof
            ? { body_parameters: { identifier: "identifier" } }
            : { path_parameters: { identifier: "identifier" } }),
          output_parameters: { status: "/result/status" },
          ...(protectedEcho ? { sensitive_inputs: ["identifier"] } : {}),
          success_contract: "HTTP 200 contains the declared result status.",
          definitive_failure_statuses: [403],
          failure_codes: { "403": "FORBIDDEN" },
          failure_contract:
            "HTTP 403 denies access without applying an operation.",
        },
      ],
      admission: {
        tenant_id: actor.tenant_id!,
        application_id: app.id,
        permission,
        admission_issuer: "https://verified.admission.invalid",
        admission_audience: "servinexa.operations",
        admission_public_key_environment: "OPERATION_PUBLIC_KEY",
        subject_key_environment: "OPERATION_MAPPING_KEY",
        channels: ["ussd"],
        subject_prefix: "servinexa.subject.v1",
        subject_namespace: [provider],
        claim_bindings: { provider },
      },
    });
    configuration.secret_references.push({
      tenant: actor.tenant_id!,
      revision,
      reference: "CONNECTOR_PROVIDER",
      environment: variable,
    });
    if (postProof)
      configuration.secret_references.push({
        tenant: actor.tenant_id!,
        revision,
        reference: "CONNECTOR_REQUEST_SIGNER",
        environment: "SERVINEXA_OPERATION_SECRET_REQUEST_SIGNER",
      });
  }
  const operations = () =>
    createConfiguredHttpOperations({
      control: system.control,
      journal: new PostgresInvocationJournal(system.pool),
      key: system.key,
      clock,
      configuration,
      environment,
    });
  async function journey(
    index: number,
    identifier = "record-01",
    mutateProof = false,
    beforeExecute?: () => void,
  ) {
    const connection = configuration.connections[index]!;
    const run = randomBytes(16).toString("hex");
    const payload = {
      sub: "verified_subject_fixture_01",
      jti: randomBytes(16).toString("hex"),
      iss: connection.admission.admission_issuer,
      aud: connection.admission.admission_audience,
      iat: clock(),
      exp: clock() + 60,
      verified_at: clock(),
      admission: "verified-channel",
      channel: "ussd",
      tenant_id: actor.tenant_id,
      application_id: connection.application_id,
      actor_id: actor.actor_id,
      run_id: run,
      provider: connection.admission.subject_namespace[0],
    };
    const header = Buffer.from(
      JSON.stringify({ alg: "EdDSA", typ: "JWT" }),
    ).toString("base64url");
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signingInput = header + "." + body;
    const proof =
      signingInput +
      "." +
      sign(
        null,
        Buffer.from(signingInput),
        mutateProof
          ? generateKeyPairSync("ed25519").privateKey
          : pair.privateKey,
      ).toString("base64url");
    const privateOperations = protectedEcho ? operations() : undefined;
    let view: OperationRunView;
    async function send(operation: "create" | "input" | "execute") {
      view = await (privateOperations ?? operations()).run(
        actor,
        connection.application_id,
        run,
        {
          document: documents[index]!,
          operation,
          ...(view! ? { revision: view.revision } : {}),
          ...(operation === "input"
            ? {
                turn_id: randomBytes(16).toString("hex"),
                event: JSON.stringify({ type: "value", value: identifier }),
              }
            : {}),
          ...(operation === "execute" ? { confirmed: true } : {}),
        },
        proof,
      );
    }
    await send("create");
    await send("input");
    expect(counts[index]).toBe(0);
    beforeExecute?.();
    await send("execute");
    return view!;
  }
  return {
    system,
    operations,
    journey,
    counts,
    echoed,
    unavailable,
    configuration,
    environment,
  };
}

it("integrates two independent providers using only protected configuration and the same executor", async () => {
  const fixture = await setup();
  const first = await fixture.journey(0);
  const second = await fixture.journey(1);
  expect(first.interaction.message).toContain("available");
  expect(second.interaction.message).toContain("unknown");
  expect(first.last_operation).toMatchObject({
    status: "succeeded",
    dispatched: true,
  });
  expect(second.last_operation).toMatchObject({
    status: "succeeded",
    dispatched: true,
  });
  expect(fixture.counts).toEqual([1, 1]);
});

it("rejects managed authentication collisions with executor-owned, verified-context and proof headers before saving", async () => {
  const fixture = await setup(true);
  const actor = await fixture.system.identity.verify(CONTROL_TOKENS.admin);
  const connection = fixture.configuration.connections[0]!;
  const capability = connection.capabilities[0]!;
  const binding = connection.bindings[0]!;
  binding.connector = parseConnector({
    ...binding.connector, base_url: "https://example.com",
    headers: {"X-Operator-Route": "operator-owned-route"},
    header_secrets: {"X-Operator-Token": "CONNECTOR_PROVIDER", AUTHORIZATION: "CONNECTOR_PROVIDER"},
  });
  binding.egress = {origin: "https://example.com", addresses: ["93.184.216.34"]};
  binding.request_proof!.audience = binding.egress.origin;
  const operations = fixture.operations();
  const registration = operations.connectionConfiguration!(connection.tenant_id, connection.application_id, capability.id, capability.contract_version)!;
  const service = new ManagedConnections(fixture.system.control, new ManagedConnectionCredentials(fixture.system.key), operations.connectionConfiguration);
  const change: ManagedConnectionChange = {
    capability_digest: digest(capability), environment: "sandbox", expected_revision: 0,
    registered_revision: connection.revision,
    configuration: {...registration.configuration, name: "Owned candidate", auth_type: "header"},
  };
  for (const header of ["Accept-Encoding", "X-Servinexa-Invocation-Id", "X-VeRiFiEd-Subject", "X-Request-Proof", "x-OPERATOR-route", "x-operator-TOKEN"]) {
    change.configuration.auth_header = header;
    await expect(service.save(actor, connection.application_id, capability.id, capability.contract_version, change))
      .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  }
  for (const auth of ["bearer", "basic"] as const) {
    change.configuration.auth_type = auth;
    change.configuration.auth_header = "X-Unused-Header";
    change.credentials = {secret: "tenant-override-credential-000001", username: "tenant-username"};
    await expect(service.save(actor, connection.application_id, capability.id, capability.contract_version, change))
      .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  }
  change.configuration.auth_type = "header";
  delete change.credentials;
  change.configuration.auth_header = "X-Provider-Auth";
  expect((await service.save(actor, connection.application_id, capability.id, capability.contract_version, change)).revision).toBe(1);
  expect(fixture.counts).toEqual([0, 0]);
});

it("preserves registered XML method and field-name constraints before accepting managed revisions", async () => {
  const fixture = await setup(true);
  const actor = await fixture.system.identity.verify(CONTROL_TOKENS.admin);
  const connection = fixture.configuration.connections[0]!;
  const capability = connection.capabilities[0]!;
  const binding = connection.bindings[0]!;
  binding.xml_root = "Lookup";
  binding.connector = parseConnector({...binding.connector, base_url: "https://example.com"});
  binding.egress = {origin: "https://example.com", addresses: ["93.184.216.34"]};
  binding.request_proof!.audience = binding.egress.origin;
  const operations = fixture.operations();
  const registration = operations.connectionConfiguration!(connection.tenant_id, connection.application_id, capability.id, capability.contract_version)!;
  const service = new ManagedConnections(fixture.system.control, new ManagedConnectionCredentials(fixture.system.key), operations.connectionConfiguration);
  const change: ManagedConnectionChange = {
    capability_digest: digest(capability), environment: "sandbox", expected_revision: 0,
    registered_revision: connection.revision,
    configuration: {...registration.configuration, name: "Owned XML candidate"},
  };
  change.configuration.method = "GET";
  change.configuration.body_parameters = {};
  change.configuration.query_parameters = {identifier: "identifier"};
  await expect(service.save(actor, connection.application_id, capability.id, capability.contract_version, change))
    .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  change.configuration.method = "POST";
  change.configuration.query_parameters = {};
  change.configuration.body_parameters = {"invalid/name": "identifier"};
  await expect(service.save(actor, connection.application_id, capability.id, capability.contract_version, change))
    .rejects.toMatchObject({status: 422, code: "INVALID_MANAGED_CONNECTION"});
  change.configuration.body_parameters = {identifier: "identifier"};
  expect((await service.save(actor, connection.application_id, capability.id, capability.contract_version, change)).revision).toBe(1);
  expect(fixture.counts).toEqual([0, 0]);
});

it("scopes private provider classification before registration instead of exposing other app/tenant secret matches", async () => {
    const fixture = await setup();
    const actor = await fixture.system.identity.verify(CONTROL_TOKENS.admin);
    const first = fixture.configuration.connections[0]!, second = fixture.configuration.connections[1]!;
    const capability = first.capabilities[0]!;
    first.bindings[0]!.connector = parseConnector({...first.bindings[0]!.connector, base_url: "https://example.com"});
    first.bindings[0]!.egress = {origin: "https://example.com", addresses: ["93.184.216.34"]};
    const ownSecret = fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_0!;
    const foreignSecret = fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_1!;
    const registered = () => fixture.operations().connectionConfiguration!(
      first.tenant_id, first.application_id, capability.id, capability.contract_version,
    )!;
    expect(registered().isCredential!(ownSecret)).toBe(true);
    expect(registered().isCredential!(foreignSecret)).toBe(false);
    const foreignApp = await fixture.system.control.createApplication({...actor, tenant_id: "other"}, "Other tenant scope", "");
    const priorRevision = second.revision;
    second.application_id = foreignApp.id;
    second.tenant_id = "other";
    second.revision = foreignApp.id + ".approved";
    second.admission.tenant_id = "other";
    second.admission.application_id = foreignApp.id;
    second.bindings.forEach((binding) => {
      binding.tenant_id = "other"; binding.integration_revision = second.revision;
    });
    fixture.configuration.secret_references.filter((reference) => reference.revision === priorRevision).forEach((reference) => {
      reference.tenant = "other"; reference.revision = second.revision;
    });
    const operations = fixture.operations();
    expect(registered().isCredential!(foreignSecret)).toBe(false);
    const service = new ManagedConnections(fixture.system.control, new ManagedConnectionCredentials(fixture.system.key), operations.connectionConfiguration);
    const change: ManagedConnectionChange = {
      capability_digest: digest(capability), environment: "sandbox", expected_revision: 0,
      registered_revision: first.revision,
      configuration: {...registered().configuration, name: "Candidate " + foreignSecret},
    };
    const saved = await service.save(actor, first.application_id, capability.id, capability.contract_version, change);
    expect(saved.revision).toBe(1);
    change.expected_revision = saved.revision;
    change.configuration.name = "Candidate " + ownSecret;
    await expect(service.save(actor, first.application_id, capability.id, capability.contract_version, change))
      .rejects.toMatchObject({code: "SECRET_PAYLOAD"});
    fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_0 = "short";
    expect(registered().isCredential!("short")).toBe(true);
    expect(registered().isCredential!("embedded-short-value")).toBe(false);
    expect(registered().isCredential!(foreignSecret)).toBe(false);
    expect(fixture.counts).toEqual([0, 0]);
});

it.each(["name", "path"] as const)(
  "rejects registered %s disclosures before the first managed revision on bounded viewer GETs",
  async (field) => {
    const fixture = await setup();
    const connection = fixture.configuration.connections[0]!;
    const capability = connection.capabilities[0]!;
    const binding = connection.bindings[0]!;
    const credential = fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_0!;
    const escaped = "%" + credential.charCodeAt(0).toString(16).padStart(2, "0") + credential.slice(1);
    if (field === "name") binding.connector.name = credential;
    else binding.transport!.path = "/records/" + escaped + "/{identifier}";
    const workspace = vi.spyOn(fixture.system.control.options.repository, "workspace")
      .mockRejectedValue(new Error("GET must not load workspace history"));
    const read = vi.spyOn(fixture.system.control.options.repository, "managedConnection");
    const api = createApp(fixture.system.control, {operationRuns: fixture.operations()});
    cleanup.push(() => api.close());
    const response = await api.inject({
      method: "GET",
      url: `/api/v1/control/connect/apps/${connection.application_id}/managed-actions/${capability.id}/${capability.contract_version}/connection?digest=${digest(capability)}`,
      headers: {authorization: "Bearer " + CONTROL_TOKENS.viewer},
    });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({error: "SECRET_PAYLOAD"});
    expect(response.body).not.toContain(credential);
    expect(response.body).not.toContain(escaped);
    expect(read).toHaveBeenCalledTimes(1);
    expect(workspace).not.toHaveBeenCalled();
    expect(fixture.counts).toEqual([0, 0]);
  },
);

it("screens unbound action settings against same-app environment credentials without classifying other app/tenant secrets", async () => {
  const fixture = await setup();
  const actor = await fixture.system.identity.verify(CONTROL_TOKENS.admin);
  const [first, second] = fixture.configuration.connections;
  const foreignApp = await fixture.system.control.createApplication({...actor, tenant_id: "other"}, "Foreign credential scope", "");
  const foreign = structuredClone(second!);
  foreign.tenant_id = "other";
  foreign.application_id = foreignApp.id;
  foreign.revision = foreignApp.id + ".r1";
  foreign.admission.tenant_id = foreign.tenant_id;
  foreign.admission.application_id = foreign.application_id;
  for (const binding of foreign.bindings) {
    binding.tenant_id = foreign.tenant_id;
    binding.integration_revision = foreign.revision;
  }
  fixture.configuration.connections.push(foreign);
  fixture.environment.SERVINEXA_OPERATION_SECRET_FOREIGN_PROVIDER = "owned-foreign-tenant-provider-secret";
  fixture.configuration.secret_references.push({
    tenant: foreign.tenant_id, revision: foreign.revision, reference: "CONNECTOR_PROVIDER",
    environment: "SERVINEXA_OPERATION_SECRET_FOREIGN_PROVIDER",
  });
  const capability = parseCapability({
    ...first!.capabilities[0]!, id: "owned.unbound",
    execution: {kind: "generic_operation", operation_id: "owned.unbound", operation_version: "1.0"},
  });
  const source = JSON.parse(readFileSync("demos/status-inquiry.mock.json", "utf8"));
  source.experience.schema_version = "1.3";
  source.experience.capability_refs.lookup.id = capability.id;
  source.experience.nodes.lookup.authorization.permission = first!.permission;
  await fixture.system.control.saveDraft(actor, first!.application_id, {
    title: "Unbound action", base_version: 0,
    definition: JSON.stringify(source.experience),
    capabilities: canonicalJson([capability]), canvas: {positions: {}, names: {}},
  });
  const deferred = deferredManagedHttpOperations({
    control: fixture.system.control,
    journal: new PostgresInvocationJournal(fixture.system.pool),
    key: fixture.system.key, clock: () => Math.floor(Date.now() / 1000),
    configuration: fixture.configuration, environment: fixture.environment,
  });
  await deferred.initialize();
  const operations = deferred.operationRuns;
  expect(operations.connectionConfiguration!(first!.tenant_id, first!.application_id, capability.id, capability.contract_version)).toBeUndefined();
  const api = createApp(fixture.system.control, {operationRuns: operations});
  cleanup.push(() => api.close());
  const change: ManagedConnectionChange = {
    capability_digest: digest(capability), environment: "sandbox", expected_revision: 0, registered_revision: null,
    configuration: {
      name: "Unbound action", base_url: "https://example.com", method: "GET", path: "/status",
      auth_type: "bearer", auth_header: "Authorization", auth_location: "header", timeout_seconds: 2,
      path_parameters: {}, query_parameters: {identifier: "identifier"}, body_parameters: {},
      output_parameters: {status: "/status"},
    },
    credentials: {secret: "owned-unbound-action-secret"},
  };
  const request = () => api.inject({
    method: "PUT",
    url: `/api/v1/control/connect/apps/${first!.application_id}/managed-actions/${capability.id}/${capability.contract_version}/connection`,
    headers: {authorization: "Bearer " + CONTROL_TOKENS.admin}, payload: change,
  });
  const ownSecret = fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_0!;
  change.configuration.name = "Public " + ownSecret;
  expect((await request()).json()).toEqual({error: "SECRET_PAYLOAD"});
  for (const secret of [
    fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_1!,
    fixture.environment.SERVINEXA_OPERATION_SECRET_FOREIGN_PROVIDER!,
  ]) {
    change.configuration.name = "Public " + secret;
    const response = await request();
    expect(response.statusCode).toBe(201);
    change.expected_revision = response.json().revision;
  }
  change.configuration.name = "Unbound action";
  const encoded = (value: string) => "%" + value.charCodeAt(0).toString(16).padStart(2, "0") + value.slice(1);
  for (const field of ["path", "base_url"] as const) {
    change.configuration.path = "/status";
    change.configuration.base_url = "https://example.com";
    const prefix = field === "path" ? "/status/" : "https://example.com/";
    change.configuration[field] = prefix + encoded(ownSecret);
    const blocked = await request();
    expect(blocked.statusCode).toBe(422);
    expect(blocked.json()).toEqual({error: "SECRET_PAYLOAD"});
    for (const value of [
      fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_1!,
      fixture.environment.SERVINEXA_OPERATION_SECRET_FOREIGN_PROVIDER!,
    ]) {
      change.configuration[field] = prefix + encoded(value);
      const response = await request();
      expect(response.statusCode).toBe(201);
      expect(response.json().configuration[field]).toBe(change.configuration[field]);
      change.expected_revision = response.json().revision;
    }
  }
  change.configuration.name = "Public " + ownSecret;
  expect((await request()).json()).toEqual({error: "SECRET_PAYLOAD"});
  expect(fixture.counts).toEqual([0, 0]);
});

it("scopes native rent credentials, subject keys and additional references before exposing managed-save classification", async () => {
  const system = await controlSystem();
  cleanup.push(async () => { await system.app.close(); await system.pool.end(); });
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const actors = [actor, actor, {...actor, tenant_id: "other"}];
  const now = 2000000000;
  const environment: NodeJS.ProcessEnv = {};
  const connections = [];
  const references = [];
  for (const [index, owner] of actors.entries()) {
    const app = await system.control.createApplication(owner, "Native rent scope " + index, "");
    const admission = generateKeyPairSync("ed25519"), signer = generateKeyPairSync("ed25519");
    environment["OWNED_RENT_CREDENTIAL_" + index] = "owned-rent-provider-secret-" + index;
    environment["OWNED_RENT_MAPPING_" + index] = randomBytes(32).toString("hex");
    environment["OWNED_RENT_PUBLIC_" + index] = admission.publicKey.export({type: "spki", format: "pem"}).toString();
    environment["SERVINEXA_OPERATION_SECRET_RENT_SIGNER_" + index] = signer.privateKey.export({type: "pkcs8", format: "pem"}).toString();
    environment["SERVINEXA_OPERATION_SECRET_RENT_EXTRA_" + index] = "short" + index;
    const connection = {
      tenant_id: owner.tenant_id!, application_id: app.id, revision: app.id + ".r1",
      egress: {origin: "https://rent.example.invalid", addresses: ["93.184.216.34"]},
      credential_reference: "CONNECTOR_RENT_TENANT", credential_scope: "tenants:access",
      approval_ref: "owned-fixture", approved_at: now - 1, expires_at: now + 3600,
      landlord_reference: "owned-landlord-" + index, tenant_issuer: "owned_tenant_" + index,
      access_mode: "read_only", contract_mode: "native_http",
      credential_environment: "OWNED_RENT_CREDENTIAL_" + index,
      admission_public_key_environment: "OWNED_RENT_PUBLIC_" + index,
      subject_key_environment: "OWNED_RENT_MAPPING_" + index,
      admission_issuer: "https://owned-admission.invalid", admission_audience: "servinexa.rent.tenant",
      channels: ["ussd"],
    };
    connections.push(connection);
    for (const [reference, name] of [
      ["CONNECTOR_RENT_SIGNER", "SERVINEXA_OPERATION_SECRET_RENT_SIGNER_"],
      ["CONNECTOR_EXTRA", "SERVINEXA_OPERATION_SECRET_RENT_EXTRA_"],
    ] as const) references.push({tenant: connection.tenant_id, revision: connection.revision, reference, environment: name + index});
  }
  const configuration = rentTenantConfiguration({schema_version: 1, connections, secret_references: references}, now);
  const capabilities = rentTenantCapabilities();
  const bindings = configuration.connections.flatMap((connection, index) => contractNativeRentBindings({
    tenant: connection.tenant_id, revision: connection.revision, origin: connection.egress.origin,
    reference: connection.credential_reference, issuer: connection.tenant_issuer,
    clientId: "owned-client-" + index, keyId: "owned-signer",
    signingReference: "CONNECTOR_RENT_SIGNER", capabilities,
  }).map((binding) => ({...binding, egress: connection.egress})));
  const operations = createRentTenantOperationRuns({
    control: system.control, configuration, bindings, environment,
    journal: new PostgresInvocationJournal(system.pool), key: system.key, clock: () => now,
  });
  const capability = capabilities.find((item) => item.id === "rent.tenant.leases")!;
  const first = configuration.connections[0]!;
  const legacy = createLegacyRentTenantOperationRuns({
    control: system.control,
    configuration: {...configuration, connections: configuration.connections.map((item) => ({...item, contract_mode: "legacy_raw_api"}))},
    environment, journal: new PostgresInvocationJournal(system.pool), key: system.key, clock: () => now,
  });
  const registered = (index: number) => {
    const connection = configuration.connections[index]!;
    return operations.connectionConfiguration!(connection.tenant_id, connection.application_id, capability.id, capability.contract_version)!;
  };
  const own = registered(0);
  expect(own.isCredential!(environment[first.credential_environment]!)).toBe(true);
  expect(operations.isConnectionCredential!(environment[first.credential_environment]!, first.tenant_id, first.application_id)).toBe(true);
  expect(legacy.isConnectionCredential!(environment[first.credential_environment]!, first.tenant_id, first.application_id)).toBe(true);
  expect(own.isCredential!("short0")).toBe(true);
  expect(own.isCredential!("prefix-short0")).toBe(false);
  for (const index of [1, 2]) {
    const connection = configuration.connections[index]!;
    for (const name of [
      connection.credential_environment, connection.subject_key_environment,
      "SERVINEXA_OPERATION_SECRET_RENT_SIGNER_" + index,
      "SERVINEXA_OPERATION_SECRET_RENT_EXTRA_" + index,
    ]) {
      expect(registered(index).isCredential!(environment[name]!)).toBe(true);
      expect(own.isCredential!(environment[name]!)).toBe(false);
    }
    expect(operations.isConnectionCredential!(environment[connection.credential_environment]!, first.tenant_id, first.application_id)).toBe(false);
    expect(legacy.isConnectionCredential!(environment[connection.credential_environment]!, first.tenant_id, first.application_id)).toBe(false);
  }
  const service = new ManagedConnections(system.control, new ManagedConnectionCredentials(system.key), operations.connectionConfiguration);
  const change: ManagedConnectionChange = {
    capability_digest: digest(capability), environment: "sandbox", expected_revision: 0,
    registered_revision: first.revision, configuration: {...own.configuration, name: "Public " + environment[first.credential_environment]!},
  };
  await expect(service.save(actor, first.application_id, capability.id, capability.contract_version, change))
    .rejects.toMatchObject({code: "SECRET_PAYLOAD"});
  for (const index of [1, 2]) {
    change.configuration.name = "Public " + environment[configuration.connections[index]!.credential_environment]!;
    change.expected_revision = (await service.save(actor, first.application_id, capability.id, capability.contract_version, change)).revision;
  }
  environment[first.credential_environment] = "short";
  expect(legacy.isConnectionCredential!("short", first.tenant_id, first.application_id)).toBe(true);
  expect(legacy.isConnectionCredential!("embedded-short-value", first.tenant_id, first.application_id)).toBe(false);
});

it.each(["embedded", "escaped", "numeric"] as const)(
  "rejects a short protected input echoed as %s without retaining its public output",
  async (mode) => {
    const fixture = await setup(true, mode);
    const view = await fixture.journey(0, "1234");
    expect(view.last_operation).toMatchObject({
      status: "failed",
      dispatched: true,
    });
    expect(fixture.counts).toEqual([1, 0]);
    const rows = await fixture.system.pool.query(
      "SELECT id,result FROM runtime_invocations",
    );
    expect(rows.rows).toHaveLength(1);
    const row = rows.rows[0]!;
    const result = JSON.parse(
      retainedJournalFallback(
        new PrivateJournalValues(fixture.system.key),
        row.id,
        "result",
        row.result,
      ),
    );
    expect(result.outputs).toEqual({});
  },
);

it("rejects forged admission and traversal before either provider is called", async () => {
  const fixture = await setup();
  await expect(fixture.journey(0, "record-01", true)).rejects.toMatchObject({
    status: 403,
  });
  const traversal = await fixture.journey(1, "../private");
  expect(traversal.last_operation).toMatchObject({
    status: "failed",
    dispatched: false,
  });
  expect(fixture.counts).toEqual([0, 0]);
});

it("rejects credential echoes and reserved context headers without exposing secrets", async () => {
  const fixture = await setup();
  fixture.echoed[0] = true;
  const view = await fixture.journey(0);
  expect(view.last_operation).toMatchObject({
    status: "failed",
    dispatched: true,
  });
  expect(JSON.stringify(view)).not.toContain(
    fixture.environment.SERVINEXA_OPERATION_SECRET_PROVIDER_0,
  );
  fixture.configuration.connections[0]!.bindings[0]!.context_headers = {
    authorization: "subject",
  };
  expect(fixture.operations).toThrow();
});

it("pins the approved HTTP mapping across reloads before any dispatch", async () => {
  const fixture = await setup();
  await expect(
    fixture.journey(0, "record-01", false, () => {
      fixture.configuration.connections[0]!.bindings[0]!.transport!.path =
        "/replacement/{identifier}";
    }),
  ).rejects.toMatchObject({
    status: 409,
    message: "OPERATION_CONFIGURATION_CONFLICT",
  });
  expect(fixture.counts).toEqual([0, 0]);
});

it("supports request-signed read-only POST for two independent configured providers", async () => {
  const fixture = await setup(true);
  expect((await fixture.journey(0)).interaction.message).toContain("available");
  expect((await fixture.journey(1)).last_operation).toMatchObject({
    status: "succeeded",
    dispatched: true,
  });
  expect(fixture.counts).toEqual([1, 1]);
});

it("fails an approved POST read on provider outage without classifying it as an uncertain write", async () => {
  const fixture = await setup(true);
  fixture.unavailable[0] = true;
  expect((await fixture.journey(0)).last_operation).toMatchObject({
    status: "failed",
    dispatched: true,
    error_code: "PROVIDER_UNAVAILABLE",
  });
  expect(fixture.counts).toEqual([1, 0]);
});

it("requires the scoped private signer and explicit POST-read approval before dispatch", async () => {
  const fixture = await setup(true);
  delete fixture.environment.SERVINEXA_OPERATION_SECRET_REQUEST_SIGNER;
  await expect(fixture.journey(0)).rejects.toMatchObject({ status: 503 });
  delete fixture.configuration.connections[0]!.bindings[0]!.transport!
    .read_only;
  expect(fixture.operations).toThrow();
  expect(fixture.counts).toEqual([0, 0]);
});

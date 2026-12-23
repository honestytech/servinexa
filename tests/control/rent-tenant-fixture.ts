import {
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Pool } from "pg";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { installManagedConnectionReads } from "./managed-connection-schema.ts";
import type {
  ExperienceDocument,
  OperationRunRequest,
  OperationRunView,
  ControlIdentity,
  SandboxLimits,
} from "@servinexa/contracts";
import { DEFAULT_SANDBOX_LIMITS } from "@servinexa/contracts";
import { createApp } from "../../apps/api/dist/app.js";
import { createRentTenantOperationRuns } from "../../apps/api/dist/integrations/rent-tenant/bootstrap.js";
import { rentTenantConfiguration } from "../../apps/api/dist/integrations/rent-tenant/configuration.js";
import { rentTenantCapabilities } from "../../apps/api/dist/integrations/rent-tenant/contracts.js";
import {
  registerContractNativeRentProvider,
  contractNativeRentBindings,
} from "./contract-native-rent-provider.ts";
import type { HttpIntegration } from "../../apps/api/src/infrastructure/http-capabilities.js";
import { PostgresInvocationJournal } from "../../apps/api/dist/infrastructure/postgres-journal.js";
import { ControlPlane } from "../../apps/api/dist/application/control-plane.js";
import { PostgresControlRepository } from "../../apps/api/dist/infrastructure/control-repository.js";
import { DevelopmentControlIdentity } from "../../apps/api/dist/infrastructure/control-identity.js";
import { DisabledHttpConfiguration } from "../../apps/api/dist/infrastructure/control-integrations.js";
import { TrustedStudioRuntime } from "../../apps/api/dist/infrastructure/studio-runtime.js";
import { localPlatform } from "../../apps/api/dist/infrastructure/local-platform.js";
import {
  epochClock,
  randomIdentifier,
} from "../../apps/api/dist/infrastructure/development-auth.js";
import {
  CONTROL_TOKENS,
  controlCredentials,
  studioTemplates,
  CARRIER_TOKEN,
  whatsappAccounts,
  whatsappKeys,
  chatCredentials,
} from "./fixture-data.ts";

interface FixtureControlSystem {
  pool: Pool;
  key: Uint8Array;
  identity: DevelopmentControlIdentity;
  control: ControlPlane;
  app: ReturnType<typeof createApp>;
  local: ReturnType<typeof localPlatform>;
}
async function controlSystem(
  limits: Partial<SandboxLimits>,
): Promise<FixtureControlSystem> {
  const url = new URL(process.env.SERVINEXA_TEST_DATABASE_URL ?? "");
  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    url.username !== "servinexa_fixture" ||
    url.password ||
    url.search ||
    url.pathname !== "/servinexa_phase2"
  )
    throw new Error("Owned fixture database required");
  const schema = "test_phase2_" + randomIdentifier();
  execFileSync(
    ".venv/bin/python",
    ["tests/postgres/reference.py", "prepare", schema],
    { stdio: "pipe" },
  );
  const pool = new Pool({
    connectionString: url.toString(),
    ssl: false,
    options: "-csearch_path=" + schema,
  });
  for (const migration of [
    "0001_control_plane.sql",
    "0002_canonical_ussd.sql",
    "0003_omnichannel.sql",
    "sandbox/0001_usage.sql",
  ])
    await pool.query(readFileSync("apps/api/migrations/" + migration, "utf8"));
  await installManagedConnectionReads(pool);
  await pool.query(
    "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES('default',$1,'draft',1,0) ON CONFLICT DO NOTHING",
    [
      JSON.stringify({
        name: "Synthetic tenant integration fixture",
        country: "",
      }),
    ],
  );
  const key = randomBytes(32);
  const identity = new DevelopmentControlIdentity(controlCredentials(), "test");
  const control = new ControlPlane({
    repository: new PostgresControlRepository(pool, {
      limits: {
        ...DEFAULT_SANDBOX_LIMITS,
        preview_requests_per_minute: 1000,
        ...limits,
      },
      clock: epochClock,
    }),
    identity,
    templates: studioTemplates(),
    clock: epochClock,
    newId: randomIdentifier,
    validationKey: key,
    integrations: new DisabledHttpConfiguration(key),
    runtime: new TrustedStudioRuntime(
      new PostgresInvocationJournal(pool),
      key,
      epochClock,
    ),
  });
  const local = localPlatform(
    control,
    pool,
    key,
    new Map([[CARRIER_TOKEN, "default"]]),
    whatsappAccounts(),
    whatsappKeys(),
    chatCredentials(),
  );
  return {
    pool,
    key,
    identity,
    control,
    local,
    app: createApp(control, local),
  };
}

type RecordValue = Record<string, string>;
interface TenantFixture {
  app: ReturnType<typeof createApp>;
  roles: Record<
    "gateway",
    {
      token: string;
      client: {
        id: string;
        permissions: string[];
        landlord_id: string;
        tenant_issuer: string;
      };
    }
  >;
  lease(label?: string, role?: string): Promise<RecordValue>;
  charge(lease: string, period?: string): Promise<RecordValue>;
  invite(lease: string): Promise<RecordValue>;
  payment(charge: string, currency?: string): Promise<RecordValue>;
  create(path: string, payload: object, role?: string): Promise<RecordValue>;
  request(
    method: "GET" | "POST",
    path: string,
    payload?: object,
    role?: string,
    subject?: string,
  ): Promise<{ statusCode: number; json(): Record<string, unknown> }>;
  close(): Promise<void>;
}
interface FixtureResponse {
  statusCode: number;
  body: string;
  json<T = Record<string, unknown>>(): T;
}
type Extra = Omit<Partial<OperationRunRequest>, "document" | "operation">;
interface RentalSession {
  id: string;
  readonly view: OperationRunView;
  start(): Promise<OperationRunView>;
  send(
    operation: OperationRunRequest["operation"],
    extra?: Extra,
  ): Promise<OperationRunView>;
  input(event: object): Promise<OperationRunView>;
  choose(label: string): Promise<OperationRunView>;
  value(value: string): Promise<OperationRunView>;
  confirm(): Promise<OperationRunView>;
  cancel(): Promise<OperationRunView>;
}
export interface RentTenantSystem {
  bindings: HttpIntegration[];
  s: Awaited<ReturnType<typeof controlSystem>>;
  api: ReturnType<typeof createApp>;
  rental: TenantFixture;
  calls: { method: string; path: string }[];
  actor: ControlIdentity;
  application: Awaited<
    ReturnType<
      Awaited<ReturnType<typeof controlSystem>>["control"]["createApplication"]
    >
  >;
  document: ExperienceDocument;
  configuration: ReturnType<typeof rentTenantConfiguration>;
  clock: { now: number };
  signing: { publicKey: KeyObject; privateKey: KeyObject };
  prefix: string;
  request(
    run: string,
    source: OperationRunRequest,
    admission?: string,
    token?: string,
  ): Promise<FixtureResponse>;
  proof(
    run: string,
    source?: Record<string, unknown>,
    key?: KeyObject,
  ): Promise<string>;
  session(): RentalSession;
  restart(): ReturnType<typeof createRentTenantOperationRuns>;
  readonly operations: ReturnType<typeof createRentTenantOperationRuns>;
  close(): Promise<void>;
}
export async function rentTenantSystem(
  options: {
    timeout_ms?: number;
    delayEnrollment?: boolean;
    admissionBridge?: boolean;
    limits?: Partial<SandboxLimits>;
    afterEnrollment?: () => Promise<void>;
    readOnly?: boolean;
    enrollmentProxyRejection?: boolean;
    unapprovedRequestKeyId?: boolean;
  } = {},
): Promise<RentTenantSystem> {
  const checkout = process.env.SERVINEXA_RENT_SERVICE_FIXTURE;
  if (!checkout || !isAbsolute(checkout) || process.env.NODE_ENV !== "test")
    throw new Error(
      "Explicit local rent-service fixture checkout required; production is forbidden",
    );
  const external = (await import(
    /* @vite-ignore */ pathToFileURL(join(checkout, "tests/tenant-fixture.ts"))
      .href
  )) as { tenantFixture(): TenantFixture };
  const rental = external.tenantFixture();
  const calls: { method: string; path: string }[] = [];
  const requestSigning = generateKeyPairSync("ed25519");
  if (options.enrollmentProxyRejection)
    rental.app.addHook("onSend", async (request, reply, payload) => {
      if (request.url === "/api/v1/tenant/operations/enroll") {
        reply.code(400).type("text/html");
        return "<html>Unclassified intermediary rejection</html>";
      }
      return payload;
    });
  rental.app.addHook("onRequest", async (request) => {
    if (
      request.url.startsWith("/api/v1/tenant/") &&
      !request.url.startsWith("/api/v1/tenant/operations/")
    )
      calls.push({ method: request.method, path: request.url });
  });
  if (options.delayEnrollment || options.afterEnrollment)
    rental.app.addHook("onSend", async (request, _reply, payload) => {
      if (
        request.method === "POST" &&
        request.url === "/api/v1/tenant/enrollments"
      ) {
        await options.afterEnrollment?.();
        if (options.delayEnrollment)
          await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      return payload;
    });
  let origin = "";
  registerContractNativeRentProvider({
    checkout,
    app: rental.app,
    origin: () => origin,
    token: rental.roles.gateway.token,
    client: rental.roles.gateway.client,
    publicKey: requestSigning.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
    keyId: "owned-request-signer",
    capabilities: rentTenantCapabilities({ support_enabled: true }),
  });
  origin = await rental.app.listen({ host: "127.0.0.1", port: 0 });
  const s = await controlSystem(options.limits ?? {});
  const actor = await s.identity.verify(CONTROL_TOKENS.admin);
  const application = await s.control.createApplication(
    actor,
    "Rent tenant — isolated integration",
    "",
    "sandbox",
  );
  const clock = { now: Math.floor(Date.now() / 1000) };
  const signing = generateKeyPairSync("ed25519");
  const prefix =
    "SERVINEXA_RENT_FIXTURE_" + randomBytes(8).toString("hex").toUpperCase();
  const values = {
    [prefix + "_TOKEN"]: rental.roles.gateway.token,
    [prefix + "_PUBLIC"]: signing.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
    [prefix + "_MAPPING"]: randomBytes(32).toString("hex"),
    ["SERVINEXA_OPERATION_SECRET_" + prefix + "_SIGNER"]:
      requestSigning.privateKey
        .export({ type: "pkcs8", format: "pem" })
        .toString(),
  };
  for (const [name, value] of Object.entries(values)) process.env[name] = value;
  const configuration = rentTenantConfiguration(
    {
      schema_version: 1,
      secret_references: [
        {
          tenant: actor.tenant_id,
          revision: application.id + ".test1",
          reference: "CONNECTOR_RENT_REQUEST_SIGNER",
          environment: "SERVINEXA_OPERATION_SECRET_" + prefix + "_SIGNER",
        },
      ],
      connections: [
        {
          tenant_id: actor.tenant_id,
          application_id: application.id,
          revision: application.id + ".test1",
          egress: { origin, addresses: ["127.0.0.1"], local_fixture: true },
          credential_reference: "CONNECTOR_RENT_TENANT",
          approval_ref: "owned-local-rehearsal",
          approved_at: clock.now - 1,
          expires_at: clock.now + 3600,
          landlord_reference: rental.roles.gateway.client.landlord_id,
          tenant_issuer: rental.roles.gateway.client.tenant_issuer,
          access_mode: options.readOnly ? "read_only" : "fixture_enrollment",
          support_enabled: true,
          credential_scope: "tenants:access",
          credential_environment: prefix + "_TOKEN",
          admission_issuer: "https://owned-admission.invalid",
          admission_audience: "servinexa.rent.tenant",
          admission_public_key_environment: prefix + "_PUBLIC",
          subject_key_environment: prefix + "_MAPPING",
          channels: ["ussd"],
          ...(options.timeout_ms
            ? {
                timeout_ms: options.delayEnrollment ? 1000 : options.timeout_ms,
              }
            : {}),
        },
      ],
    },
    clock.now,
    true,
  );
  const document = JSON.parse(
    readFileSync("demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const bindings = contractNativeRentBindings({
    tenant: actor.tenant_id!,
    revision: configuration.connections[0]!.revision,
    origin,
    reference: "CONNECTOR_RENT_TENANT",
    issuer: rental.roles.gateway.client.tenant_issuer!,
    clientId: rental.roles.gateway.client.id,
    keyId: options.unapprovedRequestKeyId
      ? "unapproved-fixture-key"
      : "owned-request-signer",
    signingReference: "CONNECTOR_RENT_REQUEST_SIGNER",
    capabilities: rentTenantCapabilities({ support_enabled: true }),
    ...(options.timeout_ms
      ? { timeout_ms: options.delayEnrollment ? 1000 : options.timeout_ms }
      : {}),
  });
  const makeOperations = () =>
    createRentTenantOperationRuns({
      control: s.control,
      configuration,
      bindings,
      journal: new PostgresInvocationJournal(s.pool),
      key: s.key,
      clock: () => clock.now,
      allowDevelopmentAdmission: true,
    });
  let operations = makeOperations();
  const api = createApp(s.control, {
    ...s.local,
    operationRuns: {
      run: (...args) => operations.run(...args),
      policy: (...args) => operations.policy(...args),
    },
  });
  if (options.admissionBridge)
    api.addHook("onRequest", async (request) => {
      const match =
        /^\/api\/v1\/control\/studio\/apps\/([a-f0-9]{32})\/operation-runs\/([a-f0-9]{32})$/.exec(
          request.url,
        );
      if (
        request.method === "POST" &&
        match?.[1] === application.id &&
        request.headers.authorization === "Bearer " + CONTROL_TOKENS.admin
      )
        request.headers["x-servinexa-channel-admission"] = await proof(
          match[2]!,
        );
    });
  await api.ready();
  async function proof(
    run: string,
    source: Record<string, unknown> = {},
    privateKey = signing.privateKey,
  ) {
    const header = Buffer.from(
      JSON.stringify({ alg: "EdDSA", typ: "JWT" }),
    ).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        admission: "verified-channel",
        verified_at: clock.now,
        channel: "ussd",
        tenant_id: actor.tenant_id,
        application_id: application.id,
        actor_id: actor.actor_id,
        rent_landlord_reference:
          configuration.connections[0]!.landlord_reference,
        rent_tenant_issuer: configuration.connections[0]!.tenant_issuer,
        run_id: run,
        sub: "synthetic-verified-person-a",
        iss: configuration.connections[0]!.admission_issuer,
        aud: "servinexa.rent.tenant",
        jti: randomBytes(16).toString("base64url"),
        iat: clock.now,
        exp: clock.now + 60,
        ...source,
      }),
    ).toString("base64url");
    const signingInput = header + "." + payload;
    return (
      signingInput +
      "." +
      sign(null, Buffer.from(signingInput), privateKey).toString("base64url")
    );
  }
  async function request(
    run: string,
    source: OperationRunRequest,
    admission?: string,
    token: string = CONTROL_TOKENS.admin,
  ) {
    return api.inject({
      method: "POST",
      url: `/api/v1/control/studio/apps/${application.id}/operation-runs/${run}`,
      headers: {
        authorization: "Bearer " + token,
        ...(admission ? { "x-servinexa-channel-admission": admission } : {}),
      },
      payload: source,
    });
  }
  function session() {
    const id = randomBytes(16).toString("hex");
    let view: OperationRunView;
    async function send(
      operation: OperationRunRequest["operation"],
      extra: Omit<Partial<OperationRunRequest>, "document" | "operation"> = {},
    ) {
      const source: OperationRunRequest = {
        document,
        operation,
        ...(view ? { revision: view.revision } : {}),
        ...extra,
      };
      const response = await request(id, source, await proof(id));
      if (response.statusCode !== 200)
        throw new Error(
          `Operation fixture ${operation}: ${response.statusCode} ${response.body}`,
        );
      view = response.json<OperationRunView>();
      return view;
    }
    async function settle() {
      for (let i = 0; view.pending?.status === "ready"; i++) {
        if (i > 12) throw new Error("Unbounded fixture operation loop");
        await send("execute", { confirmed: true });
      }
      return view;
    }
    async function input(event: object) {
      await send("input", {
        event: JSON.stringify(event),
        turn_id: randomBytes(16).toString("hex"),
      });
      return settle();
    }
    return {
      id,
      send,
      input,
      get view() {
        return view;
      },
      start: () => send("create"),
      async choose(label: string) {
        const choice = view.interaction.choices?.find(
          (item) => item.enabled && item.label.includes(label),
        );
        if (!choice) throw new Error("Missing authored choice: " + label);
        return input({ type: "selection", choice_id: choice.id });
      },
      value: (value: string) => input({ type: "value", value }),
      async confirm() {
        await send("confirm", {
          confirmed: true,
          input_digest: view.pending!.input_digest,
        });
        return settle();
      },
      cancel: () => input({ type: "confirmation", confirmed: false }),
    };
  }
  return {
    bindings,
    s,
    api,
    rental,
    calls,
    actor,
    application,
    document,
    configuration,
    clock,
    signing,
    prefix,
    request,
    proof,
    session,
    restart() {
      operations = makeOperations();
      return operations;
    },
    get operations() {
      return operations;
    },
    async close() {
      await api.close();
      await s.app.close();
      await s.pool.end();
      rental.app.server.closeAllConnections();
      await rental.close();
      for (const name of Object.keys(values)) delete process.env[name];
    },
  };
}

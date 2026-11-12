import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:https";
import type { Socket } from "node:net";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  canonicalJson,
  digest,
  type ChannelBinding,
  type StudioVersion,
  type CommercialPlan,
  type CapabilityVersion,
  type WorkspaceEntitlement,
} from "@servinexa/contracts";
import {
  type HybridDeliveryRequest,
  type HybridEnvelope,
  type HybridEnrollment,
  type HybridConversationAuthority,
  type HybridBillableExport,
  type HybridWebChatRequest,
} from "@servinexa/runtime";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { createProductionPlatform } from "../../apps/api/src/bootstrap/production.js";
import { createHybridDelivery } from "../../apps/api/src/bootstrap/hybrid-delivery.js";
import {
  PostgresGoogleAuthStore,
  googleIssuer,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import { commercialPolicyConfiguration } from "../../apps/api/src/config/commercial-policy.js";
import { parseHybridBusinessPins } from "../../apps/api/src/config/hybrid-business.js";
import type { HybridDeliveryConfiguration } from "../../apps/api/src/config/hybrid-delivery.js";
import type { ProductionConfig } from "../../apps/api/src/config/production.js";
import type { HybridBusinessPin } from "../../apps/api/src/application/hybrid-business.js";
import { packageHybrid } from "../../scripts/hybrid/package.ts";
import { publicKeyId, signHybrid } from "../../scripts/hybrid/crypto.ts";
import { retrieveHybrid } from "../../scripts/hybrid/retrieve.ts";
import { parseHybridUsageConfiguration } from "../../apps/api/src/config/hybrid-usage.js";
import { parseHybridSettlementConfiguration } from "../../apps/api/src/config/hybrid-settlement.js";
import { createApp } from "../../apps/api/src/app.js";
import { HybridWebChatBroker } from "../../apps/api/src/infrastructure/hybrid-web-chat.js";
import {
  parseHybridWebChatConfiguration,
  type HybridWebChatPolicy,
} from "../../apps/api/src/config/hybrid-web-chat.js";
import { PostgresPhoneVerificationStore } from "../../apps/api/src/infrastructure/phone-verification-store.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import { TwilioVerify } from "../../apps/api/src/infrastructure/twilio-verify.js";
import { parseConnector } from "../../apps/api/src/application/connectors.js";
import {
  contextCapability,
  contextExperience,
} from "../fixtures/channel-context.js";
import {
  provisionHybridSettlementSchema,
  verifyHybridSettlementSchema,
} from "../../apps/api/src/bootstrap/hybrid-settlement-schema.js";
import {
  provisionHybridWebChatSchema,
  verifyHybridWebChatSchema,
} from "../../apps/api/src/bootstrap/hybrid-web-chat-schema.js";

describe("governed capability-free hybrid business publication on actual API/PostgreSQL", () => {
  const directory = resolve("test-results", `hybrid-business-${randomUUID()}`);
  const now = Math.floor(Date.now() / 1000);
  const root = generateKeyPairSync("ed25519"),
    release = generateKeyPairSync("ed25519");
  const tokens = {
    admin: "svx_session_" + randomBytes(32).toString("base64url"),
    operator: "svx_session_" + randomBytes(32).toString("base64url"),
  };
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let platform: ReturnType<typeof createProductionPlatform>;
  let delivery: NonNullable<ReturnType<typeof createHybridDelivery>>;
  let listener: HybridDeliveryConfiguration, config: ProductionConfig;
  let applicationId: string, version: StudioVersion, binding: ChannelBinding;
  let runtimeDigest: string, packageRoot: string;
  const eligibility = {
    country: "GB",
    sector: "synthetic-sector",
    channel: "web_chat",
    provider: "none",
    runtime_placement: "hybrid",
    processing_region: "synthetic-region",
  };
  const file = (name: string, value: unknown) => {
    const path = join(directory, name);
    writeFileSync(path, canonicalJson(value, false), { mode: 0o600 });
    return path;
  };
  const control = (path: string, body: object) =>
    platform.app.inject({
      method: "POST",
      url: "/control/api" + path,
      headers: { authorization: "Bearer " + tokens.operator },
      payload: body,
    });
  const call = (path: string, body: object) =>
    delivery.app.inject({
      method: "POST",
      url: "/control/api/hybrid" + path,
      headers: { authorization: "Bearer " + tokens.operator },
      payload: body,
    });
  const reopen = async (business?: HybridBusinessPin[]) => {
    await delivery?.close();
    delivery = createHybridDelivery(
      { ...listener, ...(business ? { business } : {}) },
      {
        production: platform.production,
        commercial: platform.billing!,
        control: platform.control.options.repository,
        identity: platform.control.options.identity,
        clock: () => Date.now() / 1000,
        newId: () => randomUUID(),
        marketCatalog: config.commercialPolicies!.marketCatalog!,
      },
    )!;
    await delivery.start();
  };
  const enrollment = async () => {
    await reopen();
    const machine = generateKeyPairSync("ed25519");
    const scope = {
      tenantId: "default",
      applicationId,
      environment: "production" as const,
      runtimeId: "runtime-" + randomUUID(),
    };
    const reply = await call("/enrollments", {
      scope,
      bindingId: binding.id,
      runtimeDigest,
      runtimePublicKey: machine.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
      reason: "Synthetic approved enrollment",
    });
    expect(reply.statusCode, reply.body).toBe(200);
    const enrolled = reply.json() as {
      revision: number;
      enrollment: HybridEnvelope<HybridEnrollment>;
      authority: unknown;
    };
    const pin = parseHybridBusinessPins(
      canonicalJson({
        schemaVersion: 1,
        deployment: config.deployment,
        pins: [
          {
            scope,
            bindingId: binding.id,
            versionId: version.id,
            fingerprint: digest({ binding, version }),
            definitionDigest: version.fingerprint,
            capabilitiesDigest: digest([]),
            enrollmentId: enrolled.enrollment.payload.enrollmentId,
            releaseId: "business-" + randomUUID(),
            runtimeDigest,
            machineKeyId: publicKeyId(machine.publicKey),
            approvalRef: "approval-" + randomUUID(),
            approvedAt: now - 60,
            expiresAt: now + 600,
            marketProfileId: "synthetic-hybrid-market",
            eligibility,
          },
        ],
      }),
      config.deployment,
    )[0]!;
    return {
      machine,
      scope,
      enrolled,
      pin,
      path: `/tenants/default/applications/${applicationId}/runtimes/${scope.runtimeId}`,
    };
  };
  const issue = async (
    context: Awaited<ReturnType<typeof enrollment>>,
    pins = [context.pin],
  ) => {
    await reopen(pins);
    return call(context.path + "/releases", {
      revision: context.enrolled.revision,
      reason: "Synthetic protected business issue",
      mode: "advance",
      rollbackFrom: null,
      businessApprovalRef: context.pin.approvalRef,
    });
  };
  const retrieve = async (
    context: Awaited<ReturnType<typeof enrollment>>,
    sequence = 1,
  ) => {
    const at = Math.floor(Date.now() / 1000);
    const proof = signHybrid<HybridDeliveryRequest>(
      {
        kind: "servinexa.delivery-request/1",
        scope: context.scope,
        enrollmentId: context.pin.enrollmentId,
        sequence,
        issuedAt: at,
        expiresAt: at + 60,
      },
      context.machine.privateKey,
    );
    const address = delivery.app.server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned TLS listener unavailable");
    return retrieveHybrid(
      `https://127.0.0.1:${address.port}`,
      proof,
      readFileSync(listener.tls.certificatePath),
    );
  };
  const settlement = async () => {
    const context = await enrollment();
    expect((await issue(context)).statusCode).toBe(200);
    const artifact = await retrieve(context);
    const entitlement = await platform.billing!.repository.read(
      "default",
      (tx) => tx.latestEntitlement(),
    );
    const plan = await platform.billing!.repository.read("default", (tx) =>
      tx.get<CommercialPlan>("plan", entitlement!.period.plan_id),
    );
    const pin: HybridConversationAuthority = {
      kind: "servinexa.hybrid-conversation-authority/1",
      purpose: "billable-managed-conversation",
      deployment: config.deployment,
      reference: "settlement-" + randomUUID(),
      approvedBy: "synthetic-commercial-approver",
      scope: context.scope,
      bindingId: binding.id,
      enrollmentId: context.pin.enrollmentId,
      releaseId: context.pin.releaseId,
      runtimeDigest,
      businessDigest: digest(artifact.payload!.business),
      machineKeyId: context.pin.machineKeyId,
      businessApprovalRef: context.pin.approvalRef,
      entitlementDigest: digest(entitlement),
      periodId: entitlement!.period.id,
      planId: plan!.data.id,
      planDigest: digest(plan!.data),
      approvedAt: now - 1,
      expiresAt: artifact.payload!.business!.expiresAt,
    };
    const operator = await platform.control.options.identity.verify(
      tokens.operator,
    );
    const usage = parseHybridUsageConfiguration(
      canonicalJson({
        schemaVersion: 1,
        deployment: config.deployment,
        acknowledgementKey: listener.root,
        pins: [
          {
            scope: context.scope,
            enrollmentId: pin.enrollmentId,
            bindingId: binding.id,
            keyId: pin.machineKeyId,
            publicKey: context.machine.publicKey
              .export({ type: "spki", format: "pem" })
              .toString(),
            releaseIds: [pin.releaseId],
            collectors: [{ actorId: operator.actor_id, role: "operator" }],
            approval: {
              reference: "synthetic-collector",
              approvedBy: "synthetic-operator",
              approvedAt: now - 60,
              expiresAt: now + 600,
            },
          },
        ],
      }),
      config.deployment,
    );
    let api: ReturnType<typeof createProductionPlatform> | undefined;
    const reopenApi = async (
      pins: HybridConversationAuthority[] | false = [pin],
    ) => {
      await api?.app.close();
      api = createProductionPlatform(fixture.pool, {
        ...config,
        billing: {
          enforceProductionAdmission: false,
          meterManagedConversations: true,
        },
        hybridDelivery: { ...listener, business: [context.pin] },
        hybridUsage: {
          ...usage,
          ...(pins
            ? {
                settlement: parseHybridSettlementConfiguration(
                  canonicalJson({
                    schemaVersion: 1,
                    deployment: config.deployment,
                    pins,
                  }),
                  config.deployment,
                ),
              }
            : {}),
        },
      });
      await api.app.ready();
    };
    const request = (path: string, payload: unknown) =>
      api!.app.inject({
        method: "POST",
        url: "/control/api/hybrid/usage" + path,
        headers: {
          authorization: "Bearer " + tokens.operator,
          "content-type": "application/json",
        },
        payload: typeof payload === "string" ? payload : canonicalJson(payload),
      });
    const authority = () => request("/authority", { reference: pin.reference });
    const exportEvents = (
      approval: HybridEnvelope<HybridConversationAuthority>,
      ids: string[],
    ) =>
      signHybrid<HybridBillableExport>(
        {
          kind: "servinexa.hybrid-usage/2",
          purpose: "billable-managed-conversation",
          metric: "conversation",
          authority: approval,
          issuedAt: Math.floor(Date.now() / 1000),
          expiresAt: Math.floor(Date.now() / 1000) + 60,
          events: ids.map((id) => ({
            eventId: id,
            executionId: id,
            releaseId: pin.releaseId,
            startedAt: Math.floor(Date.now() / 1000),
          })),
        },
        context.machine.privateKey,
      );
    return {
      context,
      artifact,
      pin,
      reopenApi,
      request,
      authority,
      exportEvents,
      close: async () => api?.app.close(),
    };
  };
  beforeAll(async () => {
    fixture = await controlSystem();
    await expect(provisionHybridWebChatSchema(fixture.pool)).rejects.toThrow(
      "Existing dedicated Servinexa database and role required",
    );
    await expect(verifyHybridWebChatSchema(fixture.pool)).rejects.toThrow();
    for (const migration of [
      "auth/0001_google_sessions",
      "production/0001_activation",
      "documents/0001_private_payloads",
      "billing/0001_invoice_ledger",
      "billing/0002_period_indexes",
      "billing/0003_runtime_usage",
      "billing/0004_invoice_snapshots",
    ])
      await fixture.pool.query(
        readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
      );
    await expect(provisionHybridSettlementSchema(fixture.pool)).rejects.toThrow(
      "Existing dedicated Servinexa database and role required",
    );
    await expect(verifyHybridSettlementSchema(fixture.pool)).rejects.toThrow();
    for (const [fileName, table] of [
      ["0001_nonbillable_receipts", "servinexa_hybrid_usage_metadata"],
      [
        "0002_managed_conversation_settlement",
        "servinexa_hybrid_settlement_metadata",
      ],
    ]) {
      const source = readFileSync(
        `apps/api/migrations/hybrid-usage/${fileName}.sql`,
        "utf8",
      );
      await fixture.pool.query(source);
      await fixture.pool.query(
        `CREATE TABLE ${table}(singleton boolean PRIMARY KEY,digest text NOT NULL)`,
      );
      await fixture.pool.query(`INSERT INTO ${table} VALUES(true,$1)`, [
        createHash("sha256").update(source).digest("hex"),
      ]);
    }
    const sourceDigest = (name: string) =>
      createHash("sha256")
        .update(readFileSync(`apps/api/migrations/billing/${name}.sql`))
        .digest("hex");
    await fixture.pool.query(
      "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY,digest text NOT NULL)",
    );
    await fixture.pool.query(
      "INSERT INTO servinexa_billing_metadata VALUES(true,$1)",
      [sourceDigest("0001_invoice_ledger")],
    );
    await fixture.pool.query(
      "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
    );
    for (const name of [
      "0002_period_indexes",
      "0003_runtime_usage",
      "0004_invoice_snapshots",
    ])
      await fixture.pool.query(
        "INSERT INTO servinexa_billing_migrations VALUES($1,$2)",
        [name, sourceDigest(name)],
      );
    const seed = await fixture.identity.verify(CONTROL_TOKENS.admin);
    applicationId = (
      await fixture.control.createApplication(
        seed,
        "Synthetic governed hybrid",
        "",
        "production",
      )
    ).id;
    const draft = await fixture.control.saveDraft(seed, applicationId, {
      definition: canonicalJson({
        schema_version: "1.1",
        id: "synthetic-business",
        name: "Synthetic business publication",
        entry: "menu",
        default_locale: "en",
        messages: { choose: "Continue", done: "Complete" },
        nodes: {
          menu: {
            type: "menu",
            message: "choose",
            choices: [{ id: "1", label: "Continue", target: "done" }],
          },
          done: { type: "end", message: "done" },
        },
      }),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      title: "Synthetic immutable business publication",
      base_version: 0,
    });
    version = await fixture.control.publish(
      seed,
      applicationId,
      draft.id,
      draft.revision,
    );
    const member = "6".repeat(32);
    await fixture.pool.query(
      "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,'default','hybrid@example.test','admin',$2,$3)",
      [member, googleIssuer + "|93001", now],
    );
    const store = new PostgresGoogleAuthStore(fixture.pool);
    await fixture.pool.query(
      `INSERT INTO customer_onboarding(customer_id,profile,status,revision,review_due_at,updated_at)
      VALUES('default','{}','draft',1,NULL,$1)`,
      [now],
    );
    for (const [role, token] of Object.entries(tokens))
      await store.issue({
        token_hash: createHash("sha256").update(token).digest("hex"),
        member_id: role === "admin" ? member : null,
        subject: role === "admin" ? "93001" : "90001",
        operator_domain: role === "operator" ? "honestytech.cd" : null,
        created_at: now,
        expires_at: now + 3600,
      });
    config = {
      deployment: "servinexa-demo-hybrid-business",
      executionKey: randomBytes(32),
      whatsappKey: randomBytes(32),
      database: {
        host: "database",
        port: 5432,
        database: "servinexa_demo",
        user: "servinexa_demo",
        password: "synthetic-unused-password",
      },
      google: {
        clientId: "hybrid-business.apps.googleusercontent.com",
        clientSecret: "synthetic-unused-secret",
        redirects: {
          customer: "https://servinexa.example.test/studio",
          operator: "https://servinexa.example.test/admin",
        },
        operatorSubjects: ["90001"],
        operatorDomains: ["honestytech.cd"],
        sessionSeconds: 300,
      },
      billing: {
        enforceProductionAdmission: false,
        meterManagedConversations: true,
      },
      commercialPolicies: commercialPolicyConfiguration({
        schema_version: 2,
        assignments: [
          {
            tenant_id: "default",
            application_id: applicationId,
            environment: "production",
            profile_id: "synthetic-hybrid-market",
          },
        ],
        profiles: [
          {
            id: "synthetic-hybrid-market",
            status: "approved",
            approval_ref: "synthetic-market-approval",
            approved_at: now - 60,
            expires_at: now + 600,
            defaults: {
              seller: null,
              buyer_jurisdiction: "GB",
              currency: "GBP",
              minor_unit_exponent: 2,
              fx: null,
              tax: null,
              payment_terms: "Synthetic terms",
              eligibility: [eligibility],
              retention_profile_ref: "synthetic-retention",
            },
            invoice: null,
            commercial: {
              status: "approved",
              approval_ref: "synthetic-commercial",
              approved_at: now - 60,
              expires_at: now + 600,
              version: "synthetic-v1",
              markets: [
                {
                  ...eligibility,
                  status: "approved",
                  approval_ref: "synthetic-market",
                  approved_at: now - 60,
                  expires_at: now + 600,
                },
              ],
              qualifications: [],
            },
          },
        ],
      }),
    };
    vi.stubEnv("NODE_ENV", "production");
    platform = createProductionPlatform(fixture.pool, config);
    await platform.app.ready();
    const admin = await platform.control.options.identity.verify(tokens.admin);
    await platform.platform.get(admin);
    binding = await platform.channels.bind(admin, applicationId, {
      channel: "web_chat",
      version_id: version.id,
      name: "Synthetic production binding",
    });
    const operator = await platform.control.options.identity.verify(
      tokens.operator,
    );
    await platform.billing!.plan(operator, "default", {
      id: "synthetic-plan",
      version: "1",
      currency: "GBP",
      minor_unit_exponent: 2,
      subscription_minor: "0",
      usage_unit_minor: "0",
      usage_metric: "conversation",
      included_usage_quantity: "100",
      overage_enabled: false,
      overage_spend_cap_minor: "0",
      subscription_owner: "customer",
      usage_owner: "customer",
      terms: "Synthetic entitlement only",
      tax_terms: "No invoice issued",
    });
    await platform.billing!.entitlement(operator, "default", {
      id: "synthetic-entitlement",
      revision: 0,
      state: "active",
      reason: "Synthetic admission without remote billing",
      period: {
        id: "synthetic-period",
        plan_id: "synthetic-plan",
        starts_at: now - 60,
        ends_at: now + 600,
      },
    });
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const keyFile = (name: string, key: typeof root.privateKey) => {
      const path = join(directory, name);
      writeFileSync(path, key.export({ type: "pkcs8", format: "pem" }), {
        mode: 0o600,
      });
      return {
        path,
        keyId: publicKeyId(
          key === root.privateKey ? root.publicKey : release.publicKey,
        ),
      };
    };
    const storeDirectory = join(directory, "store");
    mkdirSync(storeDirectory, { mode: 0o700 });
    const tlsKey = join(directory, "tls.pem"),
      tlsCert = join(directory, "certificate.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        tlsKey,
        "-out",
        tlsCert,
      ],
      { stdio: "ignore" },
    );
    listener = {
      host: "127.0.0.1",
      port: 0,
      storeDirectory,
      root: keyFile("root.pem", root.privateKey),
      release: keyFile("release.pem", release.privateKey),
      retainedRoots: [],
      retainedReleases: [],
      tls: { keyPath: tlsKey, certificatePath: tlsCert },
      maxConcurrentRequests: 4,
    };
    const build = packageHybrid(join(directory, "build", "runtime"));
    runtimeDigest = build.runtimeDigest;
    mkdirSync(join(directory, "extracted"));
    execFileSync("tar", [
      "-xzf",
      build.archive,
      "-C",
      join(directory, "extracted"),
    ]);
    packageRoot = join(directory, "extracted", "runtime");
    await reopen();
  }, 30000);
  afterAll(async () => {
    await delivery?.close();
    await platform?.app.close();
    await fixture?.app.close();
    await fixture?.pool.end();
    rmSync(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });
  it("denies enrollment before actual workspace approval and Operator activation", async () => {
    const machine = generateKeyPairSync("ed25519");
    const input = {
      scope: {
        tenantId: "default",
        applicationId,
        environment: "production",
        runtimeId: "before-approval",
      },
      bindingId: binding.id,
      runtimeDigest,
      runtimePublicKey: machine.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
      reason: "Synthetic denial proof",
    };
    const denied = await call("/enrollments", input);
    expect(denied.statusCode, denied.body).toBe(403);
    expect(
      (
        await control("/platform/tenants/default/workspace-approval", {
          revision: 0,
          state: "approved",
          reference: "synthetic-external-review",
          expires_at: now + 600,
          reason: "Synthetic external approval",
        })
      ).statusCode,
    ).toBe(200);
    expect((await call("/enrollments", input)).statusCode).toBe(403);
    expect(
      (
        await control("/platform/tenants/default/production", {
          revision: 0,
          state: "active",
          evidence_ref: "synthetic-technical-approval",
          expires_at: now + 600,
          reason: "Synthetic exact activation",
          grants: [{ binding_id: binding.id, version_id: version.id }],
        })
      ).statusCode,
    ).toBe(200);
  });
  it("delivers an exactly pinned approved artifact over actual TLS and executes its extracted package only with the enrolled machine key", async () => {
    const context = await enrollment();
    const refused = await call(context.path + "/releases", {
      revision: context.enrolled.revision,
      reason: "No business policy",
      mode: "advance",
      rollbackFrom: null,
      businessApprovalRef: context.pin.approvalRef,
    });
    expect(refused.statusCode).toBe(403);
    const issued = await issue(context);
    expect(issued.statusCode).toBe(200);
    const artifact = await retrieve(context);
    expect(artifact.payload!.business).toMatchObject({
      authority: "managed-business-publication",
      phonePolicy: "no-end-user-authority",
      definitionDigest: version.fingerprint,
      capabilitiesDigest: digest([]),
      enrollmentId: context.pin.enrollmentId,
      releaseId: context.pin.releaseId,
      machineKeyId: publicKeyId(context.machine.publicKey),
      workspaceApprovalRevision: 1,
      activationRevision: 1,
    });
    const trust = file("trust.json", {
      scope: context.scope,
      rootKeyId: publicKeyId(root.publicKey),
      runtimeDigest,
      keys: {
        [publicKeyId(root.publicKey)]: root.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
        [publicKeyId(release.publicKey)]: release.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      },
    });
    const state = join(directory, "business-state.json");
    const invoke = (command: string, ...inputs: string[]) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [join(packageRoot, "runner.ts"), command, trust, state, ...inputs],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        ),
      );
    invoke(
      "enroll",
      file("enrollment.json", artifact.enrollment),
      file("authority.json", artifact.authority),
    );
    invoke(
      "install",
      file("release.json", artifact.release),
      file("payload.json", artifact.payload),
    );
    const machinePath = join(directory, "enrolled-machine.pem"),
      wrongPath = join(directory, "wrong-machine.pem");
    writeFileSync(
      machinePath,
      context.machine.privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    writeFileSync(
      wrongPath,
      generateKeyPairSync("ed25519").privateKey.export({
        type: "pkcs8",
        format: "pem",
      }),
      { mode: 0o600 },
    );
    expect(() => invoke("start")).toThrow();
    expect(() => invoke("start", wrongPath)).toThrow();
    expect(invoke("start", machinePath).status).toBe("waiting");
    expect(
      invoke(
        "step",
        file("choice.json", { type: "selection", choice_id: "1" }),
        machinePath,
      ).status,
    ).toBe("completed");
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS count FROM servinexa_billing_records WHERE kind='usage'",
        )
      ).rows[0].count,
    ).toBe(0);
  }, 30000);
  it("settles only explicitly opted-in packaged conversations once across concurrent delivery and process reconstruction, then consumes only signed accepted queue entries", async () => {
    const s = await settlement();
    try {
      await s.reopenApi(false);
      expect((await s.authority()).statusCode).toBe(403);
      const synthetic = s.exportEvents(signHybrid(s.pin, root.privateKey), [
        "disabled",
      ]);
      expect((await s.request("", synthetic)).statusCode).toBe(403);
      await s.reopenApi([{ ...s.pin, businessDigest: "f".repeat(64) }]);
      expect((await s.authority()).statusCode).toBe(403);
      await s.reopenApi();
      const reply = await s.authority();
      expect(reply.statusCode, reply.body).toBe(200);
      const approval =
        reply.json() as HybridEnvelope<HybridConversationAuthority>;
      const trust = file("billable-trust.json", {
        scope: s.context.scope,
        rootKeyId: publicKeyId(root.publicKey),
        runtimeDigest,
        keys: Object.fromEntries(
          [root.publicKey, release.publicKey].map((key) => [
            publicKeyId(key),
            key.export({ type: "spki", format: "pem" }).toString(),
          ]),
        ),
      });
      const state = join(directory, "billable-state.json");
      const invoke = (command: string, ...inputs: string[]) =>
        JSON.parse(
          execFileSync(
            process.execPath,
            [join(packageRoot, "runner.ts"), command, trust, state, ...inputs],
            { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
          ),
        );
      invoke(
        "enroll",
        file("billable-enrollment.json", s.artifact.enrollment),
        file("billable-lease.json", s.artifact.authority),
      );
      invoke(
        "install",
        file("billable-release.json", s.artifact.release),
        file("billable-payload.json", s.artifact.payload),
      );
      const keyPath = join(directory, "billable-machine.pem");
      writeFileSync(
        keyPath,
        s.context.machine.privateKey.export({ type: "pkcs8", format: "pem" }),
        { mode: 0o600 },
      );
      const authorityPath = file("billable-authority.json", approval);
      expect(() => invoke("start-billable", keyPath)).toThrow();
      expect(() =>
        invoke(
          "start-billable",
          file("forged-settlement.json", signHybrid(s.pin, release.privateKey)),
          keyPath,
        ),
      ).toThrow();
      expect(invoke("start-billable", authorityPath, keyPath).status).toBe(
        "waiting",
      );
      const queue = () => JSON.parse(readFileSync(state, "utf8"));
      expect(queue().conversationUsage ?? []).toHaveLength(0);
      const report = invoke("usage-billable", authorityPath, keyPath)
        .report as HybridEnvelope<HybridBillableExport>;
      expect(queue().billableConversations).toHaveLength(1);
      expect(
        (await s.request("", { ...report, signature: "_".repeat(86) }))
          .statusCode,
      ).toBe(403);
      expect(queue().billableConversations).toHaveLength(1);
      const telemetry = signHybrid(
        {
          kind: "servinexa.hybrid-usage/1",
          scope: s.pin.scope,
          enrollmentId: s.pin.enrollmentId,
          metric: "conversation",
          purpose: "nonbillable-telemetry",
          events: [
            {
              eventId: "legacy-event",
              executionId: "legacy-execution",
              releaseId: s.pin.releaseId,
              startedAt: Math.floor(Date.now() / 1000),
            },
          ],
        },
        s.context.machine.privateKey,
      );
      expect((await s.request("", telemetry)).statusCode).toBe(200);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM servinexa_billing_records WHERE kind='usage'",
          )
        ).rows[0].n,
      ).toBe(0);
      const concurrent = await Promise.all([
        s.request("", report),
        s.request("", report),
      ]);
      for (const result of concurrent)
        expect(result.statusCode, result.body).toBe(200);
      expect(concurrent[0]!.body).toBe(concurrent[1]!.body);
      await s.reopenApi();
      const replay = await s.request("", report);
      expect(replay.statusCode, replay.body).toBe(200);
      expect(replay.body).toBe(concurrent[0]!.body);
      const conflict = signHybrid(
        {
          ...report.payload,
          events: report.payload.events.map((e) => ({
            ...e,
            eventId: "changed-" + e.eventId,
          })),
        },
        s.context.machine.privateKey,
      );
      expect((await s.request("", conflict)).statusCode).toBe(409);
      const counts = (
        await fixture.pool.query(`SELECT
        (SELECT count(*)::int FROM servinexa_billing_records WHERE kind='usage') AS billing,
        (SELECT count(*)::int FROM servinexa_hybrid_settlement_events) AS events`)
      ).rows[0];
      expect(counts).toEqual({ billing: 1, events: 1 });
      const billed = (
        await fixture.pool.query(
          "SELECT document FROM servinexa_billing_records WHERE kind='usage'",
        )
      ).rows[0];
      expect(JSON.parse(billed.document).data).toMatchObject({
        quantity: "1",
        occurred_at: report.payload.events[0]!.startedAt,
        source: {
          surface: "hybrid",
          channel: "web_chat",
          version_id: version.id,
        },
      });
      invoke(
        "step",
        file("billable-choice.json", { type: "selection", choice_id: "1" }),
        keyPath,
      );
      invoke("start-billable", authorityPath, keyPath);
      expect(queue().billableConversations).toHaveLength(2);
      const reportPath = file("billable-export.json", report);
      const ack = replay.json();
      expect(() =>
        invoke(
          "usage-billable-ack",
          reportPath,
          file("billable-forged-ack.json", {
            ...ack,
            signature: "_".repeat(86),
          }),
        ),
      ).toThrow();
      expect(queue().billableConversations).toHaveLength(2);
      const ackPath = file("billable-ack.json", ack);
      expect(invoke("usage-billable-ack", reportPath, ackPath)).toMatchObject({
        removedEvents: 1,
        remainingEvents: 1,
      });
      expect(invoke("usage-billable-ack", reportPath, ackPath)).toMatchObject({
        removedEvents: 0,
        remainingEvents: 1,
      });
      const record = await delivery.service.ports.repository.read(
        s.context.scope,
      );
      expect(
        (
          await call(s.context.path + "/revocations", {
            revision: record!.revision,
            reason: "Synthetic settlement revocation",
          })
        ).statusCode,
      ).toBe(200);
      expect((await s.request("", report)).statusCode).toBe(403);
      expect(queue().billableConversations).toHaveLength(1);
    } finally {
      await s.close();
    }
  }, 30000);
  it("refuses expired, changed commercial/scope/machine authority, and duplicate-key exports without creating source or billing rows", async () => {
    const s = await settlement();
    try {
      await s.reopenApi();
      const approval = (
        await s.authority()
      ).json() as HybridEnvelope<HybridConversationAuthority>;
      const report = s.exportEvents(approval, ["scope-refusal"]);
      const before = (
        await fixture.pool.query(
          "SELECT count(*)::int AS n FROM servinexa_billing_records WHERE kind='usage'",
        )
      ).rows[0].n;
      const invalid = [
        signHybrid(
          { ...report.payload, issuedAt: now - 30, expiresAt: now - 1 },
          s.context.machine.privateKey,
        ),
        signHybrid(report.payload, generateKeyPairSync("ed25519").privateKey),
        signHybrid(
          {
            ...report.payload,
            authority: signHybrid(
              { ...s.pin, scope: { ...s.pin.scope, tenantId: "other" } },
              root.privateKey,
            ),
          },
          s.context.machine.privateKey,
        ),
        signHybrid(
          {
            ...report.payload,
            authority: signHybrid(
              { ...s.pin, periodId: "another-period" },
              root.privateKey,
            ),
          },
          s.context.machine.privateKey,
        ),
      ];
      for (const input of invalid)
        expect((await s.request("", input)).statusCode).toBe(403);
      expect(
        (
          await s.request(
            "",
            canonicalJson(report).replace('"events":', '"events":[],"events":'),
          )
        ).statusCode,
      ).toBe(422);
      for (const change of [
        { planDigest: "f".repeat(64) },
        { entitlementDigest: "f".repeat(64) },
        { planId: "unapproved-plan" },
        { runtimeDigest: "f".repeat(64) },
        { machineKeyId: "f".repeat(64) },
        { enrollmentId: "other-enrollment" },
        { releaseId: "other-release" },
        { approvedAt: now - 60, expiresAt: now - 1 },
      ]) {
        await s.reopenApi([{ ...s.pin, ...change }]);
        expect((await s.authority()).statusCode).toBe(403);
      }
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM servinexa_billing_records WHERE kind='usage'",
          )
        ).rows[0].n,
      ).toBe(before);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM servinexa_hybrid_settlement_events WHERE runtime_id=$1",
            [s.pin.scope.runtimeId],
          )
        ).rows[0].n,
      ).toBe(0);
    } finally {
      await s.close();
    }
  }, 30000);
  it("enforces included allowance and overage spend caps atomically, rolling back every event in an unaccepted multi-event export", async () => {
    const operator = await platform.control.options.identity.verify(
      tokens.operator,
    );
    const original = (await platform.billing!.repository.read("default", (tx) =>
      tx.get<CommercialPlan>("plan", "synthetic-plan"),
    ))!.data;
    const seedPeriod = async (id: string, planId: string) => {
      // Independent synthetic ledger states exercise settlement, not period-transition onboarding.
      await platform.billing!.repository.transaction("default", async (tx) => {
        const current = (await tx.latestEntitlement())!;
        const period = {
          id,
          plan_id: planId,
          starts_at: now - 60,
          ends_at: now + 600,
        };
        if (!(await tx.get("period", id)))
          await tx.append({
            kind: "period",
            id,
            tenant_id: "default",
            actor_id: operator.actor_id,
            created_at: now,
            request: period,
            data: period,
          });
        const entitlement = {
          id: "fixture-" + randomUUID(),
          revision: current.revision + 1,
          state: "active",
          reason: "Synthetic independent settlement period",
          period,
        };
        await tx.append({
          kind: "entitlement",
          id: entitlement.id,
          tenant_id: "default",
          actor_id: operator.actor_id,
          created_at: now,
          request: entitlement,
          data: entitlement,
        });
      });
    };
    try {
      for (const overage of [false, true]) {
        const id = "bounded-" + randomUUID();
        await platform.billing!.plan(operator, "default", {
          ...original,
          id,
          usage_unit_minor: "2",
          included_usage_quantity: "1",
          overage_enabled: overage,
          overage_spend_cap_minor: "1",
          ...(overage
            ? { overage_approval_ref: "synthetic-bounded-overage" }
            : {}),
        });
        await seedPeriod("period-" + id, id);
        const s = await settlement();
        try {
          await s.reopenApi();
          const approval = (
            await s.authority()
          ).json() as HybridEnvelope<HybridConversationAuthority>;
          const report = s.exportEvents(approval, [
            "bounded-first-" + id,
            "bounded-second-" + id,
          ]);
          const refused = await s.request("", report);
          expect(refused.statusCode, refused.body).toBe(429);
          expect(refused.json().error).toBe(
            overage
              ? "BILLING_SPEND_CAP_REACHED"
              : "BILLING_ALLOWANCE_EXHAUSTED",
          );
          expect(
            (
              await fixture.pool.query(
                "SELECT count(*)::int AS n FROM servinexa_billing_records WHERE kind='usage' AND document::jsonb->'data'->>'period_id'=$1",
                [s.pin.periodId],
              )
            ).rows[0].n,
          ).toBe(0);
          expect(
            (
              await fixture.pool.query(
                "SELECT count(*)::int AS n FROM servinexa_hybrid_settlement_events WHERE runtime_id=$1",
                [s.pin.scope.runtimeId],
              )
            ).rows[0].n,
          ).toBe(0);
          expect(
            (
              await fixture.pool.query(
                "SELECT count(*)::int AS n FROM servinexa_hybrid_settlement_receipts WHERE runtime_id=$1",
                [s.pin.scope.runtimeId],
              )
            ).rows[0].n,
          ).toBe(0);
          const first = signHybrid(
            { ...report.payload, events: [report.payload.events[0]!] },
            s.context.machine.privateKey,
          );
          const accepted = await s.request("", first);
          expect(accepted.statusCode, accepted.body).toBe(200);
          const replay = await s.request("", first);
          expect(replay.statusCode, replay.body).toBe(200);
          expect(replay.body).toBe(accepted.body);
          expect((await s.request("", report)).statusCode).toBe(429);
          expect(
            (
              await fixture.pool.query(
                "SELECT quantity::text FROM servinexa_billing_usage_totals WHERE customer_id='default' AND period_id=$1",
                [s.pin.periodId],
              )
            ).rows[0].quantity,
          ).toBe("1");
          expect(
            (
              await fixture.pool.query(
                "SELECT count(*)::int AS n FROM servinexa_hybrid_settlement_events WHERE runtime_id=$1",
                [s.pin.scope.runtimeId],
              )
            ).rows[0].n,
          ).toBe(1);
        } finally {
          await s.close();
        }
      }
    } finally {
      await seedPeriod("synthetic-period", "synthetic-plan");
    }
  }, 30000);
  it("refuses cross-scope, digest, enrollment, machine and market-policy pins without producing a business artifact", async () => {
    for (const change of [
      {
        scope: {
          tenantId: "other",
          applicationId,
          environment: "production" as const,
          runtimeId: "other",
        },
      },
      { definitionDigest: "a".repeat(64) },
      { capabilitiesDigest: "b".repeat(64) },
      { versionId: "another-publication" },
      { fingerprint: "e".repeat(64) },
      { enrollmentId: "another-enrollment" },
      { runtimeDigest: "c".repeat(64) },
      { machineKeyId: "d".repeat(64) },
      { marketProfileId: "unassigned-market" },
      {
        eligibility: {
          ...eligibility,
          channel: "web_chat" as const,
          runtime_placement: "hybrid" as const,
          processing_region: "unapproved-region",
        },
      },
      { expiresAt: now - 1 },
    ]) {
      const context = await enrollment();
      expect(
        (await issue(context, [{ ...context.pin, ...change }])).statusCode,
      ).toBeGreaterThanOrEqual(403);
      expect((await retrieve(context)).release).toBeNull();
    }
  });
  it("fences an actual immutable publication/version replacement before delivering an older business approval", async () => {
    const context = await enrollment();
    expect((await issue(context)).statusCode).toBe(200);
    const admin = await platform.control.options.identity.verify(tokens.admin);
    const draft = await platform.control.saveDraft(admin, applicationId, {
      definition: canonicalJson({
        ...JSON.parse(version.definition),
        name: "Synthetic replacement version",
      }),
      capabilities: version.capabilities,
      canvas: version.canvas,
      title: "Synthetic version fence",
      base_version: version.version,
    });
    const replacement = await platform.control.publish(
      admin,
      applicationId,
      draft.id,
      draft.revision,
    );
    await fixture.pool.query(
      "UPDATE connect_bindings SET version_id=$2,document=$3 WHERE id=$1",
      [
        binding.id,
        replacement.id,
        canonicalJson({ ...binding, version_id: replacement.id }),
      ],
    );
    try {
      const stopped = await retrieve(context);
      expect(stopped.release).toBeNull();
      expect(stopped.authority.payload.revokedEnrollmentIds).toContain(
        context.pin.enrollmentId,
      );
    } finally {
      await fixture.pool.query(
        "UPDATE connect_bindings SET version_id=$2,document=$3 WHERE id=$1",
        [binding.id, version.id, canonicalJson(binding)],
      );
    }
  });
  it("rechecks the protected business approval window and configuration on every delivery, not only construction", async () => {
    const context = await enrollment();
    expect((await issue(context)).statusCode).toBe(200);
    expect((await retrieve(context)).release).not.toBeNull();
    await reopen([{ ...context.pin, expiresAt: now - 1 }]);
    expect((await retrieve(context, 2)).release).toBeNull();
    const removed = await enrollment();
    expect((await issue(removed)).statusCode).toBe(200);
    await reopen();
    const stopped = await retrieve(removed);
    expect(stopped.release).toBeNull();
    expect(stopped.authority.payload.revokedEnrollmentIds).toContain(
      removed.pin.enrollmentId,
    );
  });
  it("uses the signed private package, real Verify adapter and durable canonical HTTP fences without treating a machine as end-user consent", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const original = { binding, version };
    const executeFile = promisify(execFile);
    const account = "AC" + "1".repeat(32),
      service = "VA" + "2".repeat(32);
    const providerToken = "3".repeat(32),
      verification = "VE" + "4".repeat(32);
    let phone = "",
      providerChecks = 0,
      sends = 0,
      effects = 0,
      offset = 0;
    let providerMismatch = false,
      disconnect = false;
    const effectPids: number[] = [];
    let brokerResult = "not called";
    let brokerFailure = "";
    let brokerApi: ReturnType<typeof createApp> | undefined;
    let originalEntitlement: WorkspaceEntitlement | undefined;
    const seedCommercial = async (period: WorkspaceEntitlement["period"]) => {
      // Independent owned ledger fixture; this is not a period-transition onboarding proof.
      const actor = await platform.control.options.identity.verify(
        tokens.operator,
      );
      await platform.billing!.repository.transaction("default", async (tx) => {
        const current = (await tx.latestEntitlement())!;
        if (!(await tx.get("period", period.id)))
          await tx.append({
            kind: "period",
            id: period.id,
            tenant_id: "default",
            actor_id: actor.actor_id,
            created_at: now,
            request: period,
            data: period,
          });
        const entitlement = {
          id: "owned-online-" + randomUUID(),
          revision: current.revision + 1,
          state: "active" as const,
          reason: "Independent owned online usage fixture",
          period,
        };
        await tx.append({
          kind: "entitlement",
          id: entitlement.id,
          tenant_id: "default",
          actor_id: actor.actor_id,
          created_at: now,
          request: entitlement,
          data: entitlement,
        });
      });
    };
    const sockets = new Set<Socket>();
    const server = createServer(
      {
        key: readFileSync(listener.tls.keyPath),
        cert: readFileSync(listener.tls.certificatePath),
      },
      (request, response) => {
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          void (async () => {
            const body = Buffer.concat(chunks).toString("utf8");
            if (request.url === "/runtime/api/hybrid/web-chat" && brokerApi) {
              const result = await brokerApi.inject({
                method: "POST",
                url: request.url,
                headers: { "content-type": "application/json" },
                payload: body,
              });
              brokerResult =
                result.statusCode +
                ":" +
                String(
                  result.json().code ?? result.json().error ?? "signed reply",
                );
              response.writeHead(result.statusCode, {
                "content-type": "application/json",
              });
              response.end(result.body);
            } else if (request.url === "/context") {
              expect(request.headers.authorization).toBe(
                "Bearer synthetic-hybrid-endpoint-secret",
              );
              effects++;
              if (disconnect) {
                request.socket.destroy();
                return;
              }
              response.writeHead(200, { "content-type": "application/json" });
              response.end('{"reference":"owned-business-action"}');
            } else if (request.url?.startsWith("/v2/Services/")) {
              expect(request.headers.authorization).toBe(
                "Basic " +
                  Buffer.from(account + ":" + providerToken).toString("base64"),
              );
              const form = new URLSearchParams(body);
              const checking = request.url.endsWith("/VerificationCheck");
              if (checking) {
                providerChecks++;
                expect(form.get("VerificationSid")).toBe(verification);
              } else {
                sends++;
                phone = form.get("To")!;
                expect(form.get("Channel")).toBe("sms");
              }
              response.writeHead(200, { "content-type": "application/json" });
              response.end(
                JSON.stringify({
                  sid: verification,
                  service_sid: service,
                  account_sid: account,
                  to: providerMismatch ? "+447700900999" : phone,
                  status: checking
                    ? form.get("Code") === "123456"
                      ? "approved"
                      : "pending"
                    : "pending",
                }),
              );
            } else {
              response.writeHead(404);
              response.end();
            }
          })().catch(() => {
            response.writeHead(500);
            response.end();
          });
        });
      },
    );
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned broker TLS required");
    const origin = "https://127.0.0.1:" + address.port;
    const certificate = readFileSync(listener.tls.certificatePath, "utf8");
    const businessServer = createServer(
      { key: readFileSync(listener.tls.keyPath), cert: certificate },
      (request, response) => {
        request.resume();
        request.once("end", () => {
          expect(request.url).toBe("/context");
          expect(request.headers.authorization).toBe(
            "Bearer synthetic-hybrid-endpoint-secret",
          );
          effectPids.push(Number(request.headers["x-servinexa-runtime-pid"]));
          effects++;
          if (disconnect) {
            request.socket.destroy();
            return;
          }
          response.writeHead(200, { "content-type": "application/json" });
          response.end('{"reference":"owned-business-action"}');
        });
      },
    );
    businessServer.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    await new Promise<void>((done) =>
      businessServer.listen(0, "127.0.0.1", done),
    );
    const businessAddress = businessServer.address();
    if (!businessAddress || typeof businessAddress === "string")
      throw new Error("Owned business HTTPS required");
    const businessOrigin = "https://127.0.0.1:" + businessAddress.port;
    try {
      for (const migration of [
        "phone-verification/0001_twilio_verify",
        "hybrid-web-chat/0001_broker_sessions",
        "hybrid-web-chat/0002_local_lifecycle",
      ])
        await fixture.pool.query(
          readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
        );
      const clock = () => Math.floor(Date.now() / 1000) + offset;
      await fixture.pool.query(
        "CREATE TABLE servinexa_hybrid_web_chat_metadata(singleton boolean PRIMARY KEY,digest text NOT NULL)",
      );
      await fixture.pool.query(
        "INSERT INTO servinexa_hybrid_web_chat_metadata VALUES(true,$1)",
        [
          createHash("sha256")
            .update(
              readFileSync(
                "apps/api/migrations/hybrid-web-chat/0001_broker_sessions.sql",
              ),
            )
            .digest("hex"),
        ],
      );
      await fixture.pool.query(
        "CREATE TABLE servinexa_hybrid_web_chat_lifecycle_metadata(singleton boolean PRIMARY KEY,digest text NOT NULL)",
      );
      await fixture.pool.query(
        "INSERT INTO servinexa_hybrid_web_chat_lifecycle_metadata VALUES(true,$1)",
        [
          createHash("sha256")
            .update(
              readFileSync(
                "apps/api/migrations/hybrid-web-chat/0002_local_lifecycle.sql",
              ),
            )
            .digest("hex"),
        ],
      );
      await verifyHybridWebChatSchema(fixture.pool);
      const phoneStore = new PostgresPhoneVerificationStore(
        fixture.pool,
        config.executionKey,
        clock,
        async (actor) => {
          const current = await platform.control.options.identity.verify(
            tokens.admin,
          );
          if (current.actor_id !== actor.actor_id)
            throw new Error("Actual administrator required");
        },
      );
      const admin = await platform.control.options.identity.verify(
        tokens.admin,
      );
      await phoneStore.configure(admin, applicationId, {
        revision: 0,
        enabled: true,
        account_sid: account,
        service_sid: service,
        auth_token: providerToken,
      });
      const cap: CapabilityVersion = {
        ...structuredClone(contextCapability),
        inputs: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        policy: { effect: "write", risk: "R1", confirmation_required: true },
      };
      const experience = structuredClone(contextExperience);
      const action = experience.nodes.call!;
      if (action.type !== "action")
        throw new Error("Actual action fixture required");
      action.inputs = {};
      action.confirmation_required = true;
      const draft = await platform.control.saveDraft(admin, applicationId, {
        definition: canonicalJson(experience),
        capabilities: canonicalJson([cap]),
        canvas: version.canvas,
        title: "Confirmed private hybrid HTTPS action",
        base_version: JSON.parse(
          (
            await fixture.pool.query(
              "SELECT document FROM studio_applications WHERE id=$1",
              [applicationId],
            )
          ).rows[0].document,
        ).version,
      });
      version = await platform.control.publish(
        admin,
        applicationId,
        draft.id,
        draft.revision,
      );
      binding = await platform.channels.bind(admin, applicationId, {
        channel: "web_chat",
        version_id: version.id,
        name: "Private SDK only",
        runtime_placement: "hybrid",
      });
      const operator = await platform.control.options.identity.verify(
        tokens.operator,
      );
      originalEntitlement = await platform.billing!.repository.read(
        "default",
        async (tx) => (await tx.latestEntitlement())!,
      );
      await platform.billing!.plan(operator, "default", {
        id: "hybrid-online-plan",
        version: "1",
        currency: "GBP",
        minor_unit_exponent: 2,
        subscription_minor: "0",
        usage_unit_minor: "2",
        usage_metric: "conversation",
        included_usage_quantity: "3",
        overage_enabled: true,
        overage_spend_cap_minor: "2",
        overage_approval_ref: "synthetic-online-overage-approval",
        subscription_owner: "customer",
        usage_owner: "customer",
        terms: "Owned online conversation admission fixture",
        tax_terms: "No payment or invoice",
      });
      await seedCommercial({
        id: "hybrid-online-period",
        plan_id: "hybrid-online-plan",
        starts_at: now - 60,
        ends_at: now + 600,
      });
      const status = await platform.production.status(operator, "default");
      const activated = await control("/platform/tenants/default/production", {
        revision: status.revision,
        state: "active",
        evidence_ref: "synthetic-hybrid-http-review",
        expires_at: now + 600,
        reason: "Exact confirmed hybrid WebChat grant",
        grants: [
          { binding_id: original.binding.id, version_id: original.version.id },
          { binding_id: binding.id, version_id: version.id },
        ],
      });
      expect(activated.statusCode, activated.body).toBe(200);
      const context = await enrollment();
      const commercial = await platform.billing!.repository.read(
        "default",
        async (tx) => {
          const entitlement = (await tx.latestEntitlement())!;
          return {
            entitlementDigest: digest(entitlement),
            periodId: entitlement.period.id,
            planId: entitlement.period.plan_id,
            planDigest: digest(
              (await tx.get<CommercialPlan>(
                "plan",
                entitlement.period.plan_id,
              ))!.data,
            ),
          };
        },
      );
      const configuration = {
        brokerOrigin: origin,
        phone: { revision: 1, account_sid: account, service_sid: service },
        commercial,
        usage: {
          kind: "servinexa.hybrid-online-conversation-usage/1" as const,
          approvalRef: "synthetic-online-usage-approval",
          approvedBy: "synthetic-commercial-approver",
          approvedAt: now - 60,
          expiresAt: now + 600,
        },
        grants: [
          {
            capability_id: cap.id,
            version: cap.contract_version,
            permission: "fixture.context",
            risks: ["R1"],
          },
        ],
        secrets: [
          {
            revision: "fixture.context",
            reference: "CONNECTOR_HYBRID_HTTP",
            environment: "SERVINEXA_TEST_HYBRID_HTTP_SECRET",
          },
        ],
        integrations: [
          {
            tenant_id: "default",
            capability_id: cap.id,
            version: cap.contract_version,
            integration_revision: "fixture.context",
            capability_digest: digest(cap),
            connector: parseConnector({
              base_url: businessOrigin,
              auth_type: "bearer",
              auth_secret: "CONNECTOR_HYBRID_HTTP",
              timeout_seconds: 1,
            }),
            egress: {
              origin: businessOrigin,
              addresses: ["127.0.0.1"],
              local_fixture: true,
            },
            success_contract:
              "Owned HTTPS typed reference confirms this action.",
            body_parameters: {},
            output_parameters: { reference: "/reference" },
            provider_idempotency: false,
          },
        ],
      };
      const registrations = {
        integrations: configuration.integrations,
        credentialReferences: ["CONNECTOR_HYBRID_HTTP"],
      };
      const policy: HybridWebChatPolicy = {
        brokerOrigin: origin,
        registrationDigest: digest(registrations),
        phone: configuration.phone,
        commercial,
        usage: configuration.usage,
        grants: configuration.grants,
      };
      expect(canonicalJson(policy)).not.toContain("CONNECTOR_HYBRID_HTTP");
      expect(canonicalJson(policy)).not.toContain(businessOrigin);
      expect(process.env.SERVINEXA_TEST_HYBRID_HTTP_SECRET).toBeUndefined();
      context.pin = {
        ...context.pin,
        capabilitiesDigest: digest([cap]),
        actionPolicyDigest: digest(policy),
      };
      expect((await issue(context)).statusCode).toBe(200);
      let artifact = await retrieve(context);
      expect(artifact.payload!.business!.phonePolicy).toBe(
        "twilio-verify-per-action",
      );
      const brokerConfig = parseHybridWebChatConfiguration(
        canonicalJson({
          schemaVersion: 1,
          deployment: config.deployment,
          pins: [
            {
              scope: context.scope,
              bindingId: binding.id,
              enrollmentId: context.pin.enrollmentId,
              releaseId: context.pin.releaseId,
              runtimeDigest,
              machineKeyId: context.pin.machineKeyId,
              businessApprovalRef: context.pin.approvalRef,
              approvedAt: now - 60,
              expiresAt: now + 600,
              policy,
            },
          ],
        }),
        config.deployment,
      );
      const provider = new TwilioVerify((async (url, options) => {
        expect(new URL(String(url)).origin).toBe("https://verify.twilio.com");
        const { request } = await import("node:https");
        return new Promise<Response>((resolve, reject) => {
          const req = request(
            origin + new URL(String(url)).pathname,
            {
              method: options?.method,
              headers: options?.headers as Record<string, string>,
              ca: certificate,
            },
            (res) => {
              const data: Buffer[] = [];
              res.on("data", (part: Buffer) => data.push(part));
              res.once("end", () =>
                resolve(
                  new Response(Buffer.concat(data), {
                    status: res.statusCode!,
                  }),
                ),
              );
            },
          );
          req.once("error", reject);
          req.end(options?.body);
        });
      }) as typeof fetch);
      const reconstruct = async () => {
        await brokerApi?.close();
        const broker = new HybridWebChatBroker({
          pool: fixture.pool,
          config: brokerConfig,
          hybrid: delivery.service,
          production: platform.production,
          billing: platform.billing!,
          billingRepository: new PostgresBillingRepository(fixture.pool),
          phoneStore,
          key: config.executionKey,
          clock,
          provider,
        });
        const handle = broker.handle.bind(broker);
        vi.spyOn(broker, "handle").mockImplementation(async (input) => {
          try {
            return await handle(input);
          } catch (error) {
            brokerFailure =
              error instanceof Error
                ? error.name + ":" + error.message
                : "unknown failure";
            throw error;
          }
        });
        brokerApi = createApp(platform.control, { hybridWebChat: broker });
        await brokerApi.ready();
      };
      await reconstruct();
      const trust = file("http-trust.json", {
        scope: context.scope,
        runtimeDigest,
        rootKeyId: publicKeyId(root.publicKey),
        keys: {
          [publicKeyId(root.publicKey)]: root.publicKey
            .export({ type: "spki", format: "pem" })
            .toString(),
          [publicKeyId(release.publicKey)]: release.publicKey
            .export({ type: "spki", format: "pem" })
            .toString(),
        },
      });
      let state = join(directory, "http-installation.json");
      const machinePath = join(directory, "http-machine.pem");
      writeFileSync(
        machinePath,
        context.machine.privateKey.export({ type: "pkcs8", format: "pem" }),
        { mode: 0o600 },
      );
      const policyPath = file("http-action-policy.json", policy);
      const caPath = join(directory, "http-ca.pem");
      writeFileSync(caPath, certificate, { mode: 0o600 });
      const credentialPath = join(directory, "customer-runtime-credential");
      writeFileSync(credentialPath, "synthetic-hybrid-endpoint-secret", {
        mode: 0o600,
      });
      const localPath = file("customer-runtime-config.json", {
        registrations,
        credentials: { CONNECTOR_HYBRID_HTTP: credentialPath },
        resultKey: randomBytes(32).toString("hex"),
      });
      const driver = join(directory, "local-customer-driver.mjs");
      writeFileSync(
        driver,
        `import { readFileSync } from "node:fs";
import { runHybridWebChat } from ${JSON.stringify(pathToFileURL(join(packageRoot, "runner.ts")).href)};
console.log(JSON.stringify(await runHybridWebChat(process.argv.slice(2), ${JSON.stringify(packageRoot)},
 {certificate:readFileSync(${JSON.stringify(caPath)}, "utf8")})));`,
        { mode: 0o600 },
      );
      const local = async (command: string, ...args: string[]) =>
        JSON.parse(
          (
            await executeFile(
              process.execPath,
              command === "web-chat"
                ? [driver, trust, state, ...args]
                : [
                    join(packageRoot, "runner.ts"),
                    command,
                    trust,
                    state,
                    ...args,
                  ],
              { encoding: "utf8" },
            )
          ).stdout,
        );
      const sdk = async (operation: string, input: unknown = {}) => {
        try {
          return await local(
            "web-chat",
            policyPath,
            machinePath,
            file("http-operation.json", { operation, input }),
            localPath,
            caPath,
          );
        } catch {
          throw new Error(
            `Private SDK ${operation} failed; broker ${brokerResult}; ${brokerFailure}`,
          );
        }
      };
      await local(
        "enroll",
        file("http-enrollment.json", artifact.enrollment),
        file("http-authority.json", artifact.authority),
      );
      await local(
        "install",
        file("http-release.json", artifact.release),
        file("http-payload.json", artifact.payload),
      );
      await expect(local("start", machinePath)).rejects.toThrow();
      await fixture.pool.query(
        `INSERT INTO servinexa_hybrid_web_chat_sessions(id,tenant_id,application_id,runtime_id,document,lifecycle,expires_at)
        SELECT 'synthetic-terminal-'||n,'default',$1,$2,'{}','terminal',$3 FROM generate_series(1,256) n`,
        [applicationId, context.scope.runtimeId, clock() - 1],
      );
      await fixture.pool.query(
        `INSERT INTO servinexa_hybrid_web_chat_sessions(id,tenant_id,application_id,runtime_id,document,lifecycle,expires_at)
        SELECT 'synthetic-live-'||n,'default',$1,$2,'{}','live',$3 FROM generate_series(1,256) n`,
        [applicationId, context.scope.runtimeId, clock() + 600],
      );
      const capacity = await brokerApi!.inject({
        method: "POST",
        url: "/runtime/api/hybrid/web-chat",
        payload: signHybrid<HybridWebChatRequest>(
          {
            kind: "servinexa.hybrid-web-chat-request/1",
            scope: context.scope,
            enrollmentId: context.pin.enrollmentId,
            releaseId: context.pin.releaseId,
            runtimeDigest,
            conversationId: "capacity-denial",
            sessionSecret: randomBytes(32).toString("base64url"),
            sequence: 1,
            issuedAt: clock(),
            expiresAt: clock() + 30,
            operation: "open",
            input: {},
          },
          context.machine.privateKey,
        ),
      });
      expect(capacity.statusCode).toBe(429);
      expect(capacity.json().error).toBe("HYBRID_WEB_CHAT_CAPACITY");
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM servinexa_billing_records WHERE kind='usage' AND document::jsonb->'data'->>'period_id'='hybrid-online-period'",
          )
        ).rows[0].n,
      ).toBe(0);
      await fixture.pool.query(
        "UPDATE servinexa_hybrid_web_chat_sessions SET expires_at=$1 WHERE id LIKE 'synthetic-live-%'",
        [clock() - 1],
      );
      const opened = await sdk("open");
      expect(opened.status).toBe("waiting");
      expect(opened.conversationExpiresAt).toBeLessThanOrEqual(clock() + 600);
      expect(opened.usage).toMatchObject({
        kind: "servinexa.hybrid-online-conversation-receipt/1",
        quantity: "1",
        periodId: "hybrid-online-period",
      });
      const onlineUsage = async () =>
        (
          await fixture.pool.query(
            "SELECT document::jsonb->'data' AS data FROM servinexa_billing_records WHERE kind='usage' AND document::jsonb->'data'->>'period_id'='hybrid-online-period'",
          )
        ).rows.map((row) => row.data);
      expect((await onlineUsage()).map((usage) => usage.quantity)).toEqual([
        "1",
      ]);
      const pending = await sdk("input", {
        event: { type: "selection", choice_id: "1" },
        revision: opened.revision,
        turnId: "choose-action",
      });
      await expect(sdk("execute")).rejects.toThrow();
      await expect(sdk("phone", { value: "+447700900123" })).rejects.toThrow();
      expect(sends).toBe(0);
      await expect(
        sdk("confirm", {
          ...pending.pending,
          inputDigest: "f".repeat(64),
          confirmed: true,
        }),
      ).rejects.toThrow();
      await sdk("confirm", { ...pending.pending, confirmed: true });
      expect((await sdk("phone", { value: "+447700900123" })).phone.step).toBe(
        "code",
      );
      expect(
        (await sdk("phone", { value: "000000" })).permissionExpiresAt,
      ).toBeNull();
      providerMismatch = true;
      expect(
        (await sdk("phone", { value: "123456" })).permissionExpiresAt,
      ).toBeNull();
      providerMismatch = false;
      const allowed = await sdk("phone", { value: "123456" });
      expect(allowed.permissionExpiresAt).toBeGreaterThan(clock());
      expect(providerChecks).toBe(3);
      expect(sends).toBe(1);
      expect(effects).toBe(0);
      let lastProof: ReturnType<typeof signHybrid<HybridWebChatRequest>>;
      const probe = async (
        change: Partial<HybridWebChatRequest> = {},
        permissionChange?: object,
        wrongKey = false,
      ) => {
        const installation = JSON.parse(readFileSync(state, "utf8"));
        const session = installation.webChat;
        session.sequence++;
        file("http-installation.json", installation);
        const request: HybridWebChatRequest = {
          kind: "servinexa.hybrid-web-chat-request/1",
          scope: context.scope,
          enrollmentId: context.pin.enrollmentId,
          releaseId: context.pin.releaseId,
          runtimeDigest,
          conversationId: session.conversationId,
          sessionSecret: session.sessionSecret,
          sequence: session.sequence,
          issuedAt: clock(),
          expiresAt: clock() + 30,
          operation: "execute",
          input: {
            permission: permissionChange
              ? {
                  ...session.permission,
                  payload: {
                    ...session.permission.payload,
                    ...permissionChange,
                  },
                }
              : session.permission,
          },
          ...change,
        };
        lastProof = signHybrid(
          request,
          wrongKey
            ? generateKeyPairSync("ed25519").privateKey
            : context.machine.privateKey,
        );
        return brokerApi!.inject({
          method: "POST",
          url: "/runtime/api/hybrid/web-chat",
          payload: lastProof,
        });
      };
      expect(
        (await probe({}, { inputDigest: "f".repeat(64) })).statusCode,
      ).toBe(403);
      expect(
        (await probe({ sessionSecret: randomBytes(32).toString("base64url") }))
          .statusCode,
      ).toBe(403);
      expect(
        (await probe({ conversationId: "other-customer" })).statusCode,
      ).toBe(403);
      expect((await probe({}, undefined, true)).statusCode).toBe(403);
      offset = 31;
      expect((await probe()).statusCode).toBe(403);
      offset = 0;
      const appRow = (
        await fixture.pool.query(
          "SELECT document FROM studio_applications WHERE id=$1",
          [applicationId],
        )
      ).rows[0].document;
      await fixture.pool.query(
        "UPDATE studio_applications SET document=$2 WHERE id=$1",
        [
          applicationId,
          canonicalJson({ ...JSON.parse(appRow), status: "archived" }),
        ],
      );
      try {
        expect((await probe()).statusCode).toBe(403);
      } finally {
        await fixture.pool.query(
          "UPDATE studio_applications SET document=$2 WHERE id=$1",
          [applicationId, appRow],
        );
      }
      expect(effects).toBe(0);
      const consumedOnly = await probe();
      expect(consumedOnly.statusCode, consumedOnly.body).toBe(200);
      expect(consumedOnly.json().payload.result.consumption).toMatchObject({
        invocationId: pending.pending.invocationId,
      });
      expect(consumedOnly.json().payload.result.view).toBeUndefined();
      expect(effects).toBe(0);
      await expect(sdk("ack", { terminal: true })).rejects.toThrow();
      await reconstruct();
      const localPerformed = await sdk("execute");
      expect(localPerformed.status).toBe("completed");
      expect(localPerformed.executionPlacement).toBe("customer-runtime");
      expect(effectPids).toEqual([localPerformed.runtimePid]);
      expect(effectPids[0]).not.toBe(process.pid);
      expect(effects).toBe(1);
      await reconstruct();
      const repeated = await probe();
      expect(repeated.statusCode).toBe(200);
      const replay = await Promise.all(
        [1, 2].map(() =>
          brokerApi!.inject({
            method: "POST",
            url: "/runtime/api/hybrid/web-chat",
            payload: lastProof!,
          }),
        ),
      );
      expect(replay.map((reply) => reply.statusCode)).toEqual([200, 200]);
      expect(replay.map((reply) => reply.body)).toEqual([
        repeated.body,
        repeated.body,
      ]);
      expect(
        (
          await brokerApi!.inject({
            method: "POST",
            url: "/runtime/api/hybrid/web-chat",
            payload: signHybrid(
              { ...lastProof!.payload, operation: "status", input: {} },
              context.machine.privateKey,
            ),
          })
        ).statusCode,
      ).toBe(409);
      expect((await sdk("recover")).status).toBe("completed");
      expect(effects).toBe(1);
      expect((await onlineUsage()).map((usage) => usage.quantity)).toEqual([
        "1",
      ]);
      const sealed = await fixture.pool.query(
        "SELECT document FROM servinexa_hybrid_web_chat_sessions",
      );
      expect(canonicalJson(sealed.rows)).not.toContain("+447700900123");
      expect(canonicalJson(sealed.rows)).not.toContain("123456");
      const internalId =
        "hybrid.webchat." +
        digest([context.scope, allowed.conversationId]).slice(0, 40);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM runtime_invocations WHERE conversation_id=$1",
            [internalId],
          )
        ).rows[0].n,
      ).toBe(0);
      expect(
        Object.keys(
          JSON.parse(readFileSync(state, "utf8")).webChat.journal.invocations,
        ),
      ).toHaveLength(1);
      expect(
        (
          await fixture.pool.query(
            "SELECT lifecycle FROM servinexa_hybrid_web_chat_sessions WHERE id=$1",
            [internalId],
          )
        ).rows[0].lifecycle,
      ).toBe("terminal");
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM servinexa_hybrid_web_chat_sessions WHERE lifecycle='expired'",
          )
        ).rows[0].n,
      ).toBe(256);
      const anotherConfirmedSession = async (name: string, phone: string) => {
        state = join(directory, name + ".json");
        await local(
          "enroll",
          file("http-enrollment.json", artifact.enrollment),
          file("http-authority.json", artifact.authority),
        );
        await local(
          "install",
          file("http-release.json", artifact.release),
          file("http-payload.json", artifact.payload),
        );
        const view = await sdk("open");
        const next = await sdk("input", {
          event: { type: "selection", choice_id: "1" },
          revision: view.revision,
          turnId: "new-confirmed-action",
        });
        await expect(sdk("execute")).rejects.toThrow();
        await sdk("confirm", { ...next.pending, confirmed: true });
        await sdk("phone", { value: phone });
        expect(
          (await sdk("phone", { value: "123456" })).permissionExpiresAt,
        ).toBeGreaterThan(clock());
      };
      disconnect = true;
      await anotherConfirmedSession("http-unknown", "+447700900124");
      expect((await sdk("execute")).invocationStatus).toBe("unknown");
      expect(effects).toBe(2);
      await reconstruct();
      expect((await sdk("execute")).invocationStatus).toBe("unknown");
      expect((await sdk("recover")).invocationStatus).toBe("unknown");
      expect(effects).toBe(2);
      expect((await onlineUsage()).map((usage) => usage.quantity)).toEqual([
        "1",
        "1",
      ]);
      expect(
        (await onlineUsage()).every(
          (usage) =>
            usage.source.hybrid_authority.kind ===
            "servinexa.hybrid-online-conversation-usage/1",
        ),
      ).toBe(true);
      disconnect = false;
      const replacementDraft = await platform.control.saveDraft(
        admin,
        applicationId,
        {
          definition: canonicalJson({
            ...experience,
            name: "Replacement confirmed hybrid workflow",
          }),
          capabilities: version.capabilities,
          canvas: version.canvas,
          title: "Actual replacement publication",
          base_version: version.version,
        },
      );
      version = await platform.control.publish(
        admin,
        applicationId,
        replacementDraft.id,
        replacementDraft.revision,
      );
      binding = { ...binding, version_id: version.id };
      await fixture.pool.query(
        "UPDATE connect_bindings SET version_id=$2,document=$3 WHERE id=$1",
        [binding.id, version.id, canonicalJson(binding)],
      );
      const reapproved = await control("/platform/tenants/default/production", {
        revision: (await platform.production.status(operator, "default"))
          .revision,
        state: "active",
        evidence_ref: "synthetic-updated-http-review",
        expires_at: now + 600,
        reason: "Exact immutable hybrid replacement",
        grants: [
          { binding_id: original.binding.id, version_id: original.version.id },
          { binding_id: binding.id, version_id: version.id },
        ],
      });
      expect(reapproved.statusCode, reapproved.body).toBe(200);
      context.enrolled.revision = (
        await delivery.service.status(operator, context.scope)
      ).revision;
      context.pin = {
        ...context.pin,
        releaseId: "replacement-" + randomUUID(),
        versionId: version.id,
        definitionDigest: version.fingerprint,
        fingerprint: digest({ binding, version }),
      };
      const replacement = await issue(context);
      expect(replacement.statusCode, replacement.body).toBe(200);
      artifact = await retrieve(context, 2);
      brokerConfig.pins[0]!.releaseId = context.pin.releaseId;
      await local(
        "install",
        file("http-replacement-release.json", artifact.release),
        file("http-replacement-payload.json", artifact.payload),
      );
      await reconstruct();
      await expect(sdk("status")).rejects.toThrow();
      expect(effects).toBe(2);
      await anotherConfirmedSession("http-revoked", "+447700900125");
      const peer = () => ({
        conversationId: randomUUID(),
        sessionSecret: randomBytes(32).toString("base64url"),
        sequence: 0,
      });
      const peerCall = async (
        target: ReturnType<typeof peer>,
        operation: HybridWebChatRequest["operation"],
        input: unknown = {},
      ) =>
        brokerApi!.inject({
          method: "POST",
          url: "/runtime/api/hybrid/web-chat",
          payload: signHybrid<HybridWebChatRequest>(
            {
              kind: "servinexa.hybrid-web-chat-request/1",
              scope: context.scope,
              enrollmentId: context.pin.enrollmentId,
              releaseId: context.pin.releaseId,
              runtimeDigest,
              conversationId: target.conversationId,
              sessionSecret: target.sessionSecret,
              sequence: ++target.sequence,
              issuedAt: clock(),
              expiresAt: clock() + 30,
              operation,
              input,
            },
            context.machine.privateKey,
          ),
        });
      const failed = peer();
      const failedId =
        "hybrid.webchat." +
        digest([context.scope, failed.conversationId]).slice(0, 40);
      await fixture.pool.query(
        `ALTER TABLE servinexa_hybrid_web_chat_sessions ADD CONSTRAINT synthetic_online_admission_failure CHECK(id <> '${failedId}')`,
      );
      try {
        expect(
          (await peerCall(failed, "open")).statusCode,
        ).toBeGreaterThanOrEqual(400);
      } finally {
        await fixture.pool.query(
          "ALTER TABLE servinexa_hybrid_web_chat_sessions DROP CONSTRAINT synthetic_online_admission_failure",
        );
      }
      expect(await onlineUsage()).toHaveLength(3);
      expect(
        (
          await fixture.pool.query(
            "SELECT id FROM servinexa_hybrid_web_chat_sessions WHERE id=$1",
            [failedId],
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await fixture.pool.query(
            "SELECT id FROM runtime_conversations WHERE id=$1",
            [failedId],
          )
        ).rowCount,
      ).toBe(0);
      const contenders = [peer(), peer()];
      const race = await Promise.all(
        contenders.map((target) => peerCall(target, "open")),
      );
      expect(race.map((response) => response.statusCode).sort()).toEqual([
        200, 429,
      ]);
      const rejected = race.find((response) => response.statusCode === 429)!;
      expect(rejected.json().error).toBe("BILLING_SPEND_CAP_REACHED");
      const winnerIndex = race.findIndex(
          (response) => response.statusCode === 200,
        ),
        winner = contenders[winnerIndex]!;
      expect(await onlineUsage()).toHaveLength(4);
      expect(
        (await onlineUsage()).every((usage) => usage.quantity === "1"),
      ).toBe(true);
      expect((await peerCall(peer(), "open")).statusCode).toBe(429);
      expect(effects).toBe(2);
      const revokedState = state;
      state = join(directory, "http-last-admitted-installation.json");
      await local(
        "enroll",
        file("http-enrollment.json", artifact.enrollment),
        file("http-authority.json", artifact.authority),
      );
      await local(
        "install",
        file("http-release.json", artifact.release),
        file("http-payload.json", artifact.payload),
      );
      const winnerInstallation = JSON.parse(readFileSync(state, "utf8"));
      winnerInstallation.webChat = {
        conversationId: winner.conversationId,
        sessionSecret: winner.sessionSecret,
        sequence: winner.sequence,
      };
      writeFileSync(state, canonicalJson(winnerInstallation), { mode: 0o600 });
      const winnerView = await sdk("open");
      const selected = await sdk("input", {
        event: { type: "selection", choice_id: "1" },
        revision: winnerView.revision,
        turnId: "last-admitted-action",
      });
      await sdk("confirm", { ...selected.pending, confirmed: true });
      await sdk("phone", { value: "+447700900126" });
      await sdk("phone", { value: "123456" });
      const performed = await sdk("execute");
      expect(performed.status).toBe("completed");
      expect(effectPids.at(-1)).toBe(performed.runtimePid);
      expect(effectPids.every((pid) => pid > 0 && pid !== process.pid)).toBe(
        true,
      );
      expect(effects).toBe(3);
      await reconstruct();
      expect((await sdk("execute")).status).toBe("completed");
      expect((await sdk("recover")).status).toBe("completed");
      expect(await onlineUsage()).toHaveLength(4);
      expect(effects).toBe(3);
      state = revokedState;
      const runtimeStatus = await delivery.service.status(
        operator,
        context.scope,
      );
      const revoked = await call(context.path + "/revocations", {
        revision: runtimeStatus.revision,
        reason: "Synthetic enrollment revocation before effect",
      });
      expect(revoked.statusCode, revoked.body).toBe(200);
      await expect(sdk("execute")).rejects.toThrow();
      await reconstruct();
      await expect(sdk("status")).rejects.toThrow();
      expect(sends).toBe(4);
      expect(effects).toBe(3);
    } finally {
      await brokerApi?.close();
      if (originalEntitlement) {
        await seedCommercial(originalEntitlement.period);
      }
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done, reject) =>
        server.close((error) => (error ? reject(error) : done())),
      );
      await new Promise<void>((done, reject) =>
        businessServer.close((error) => (error ? reject(error) : done())),
      );
      binding = original.binding;
      version = original.version;
      vi.stubEnv("NODE_ENV", "production");
    }
  }, 90000);
  it("rechecks current lifecycle/version and approval revisions, durably returning stop authority after revocation", async () => {
    const context = await enrollment();
    expect((await issue(context)).statusCode).toBe(200);
    const active = await retrieve(context);
    expect(active.release).not.toBeNull();
    const original = await fixture.pool.query(
      "SELECT document FROM studio_applications WHERE id=$1",
      [applicationId],
    );
    const app = JSON.parse(original.rows[0].document);
    await fixture.pool.query(
      "UPDATE studio_applications SET document=$2 WHERE id=$1",
      [applicationId, canonicalJson({ ...app, status: "archived" })],
    );
    try {
      const stopped = await retrieve(context, 2);
      expect(stopped.release).toBeNull();
      expect(stopped.authority.payload.revokedEnrollmentIds).toContain(
        context.pin.enrollmentId,
      );
      await reopen([context.pin]);
      expect((await retrieve(context, 3)).release).toBeNull();
    } finally {
      await fixture.pool.query(
        "UPDATE studio_applications SET document=$2 WHERE id=$1",
        [applicationId, original.rows[0].document],
      );
    }
    const next = await enrollment();
    expect((await issue(next)).statusCode).toBe(200);
    const s = await settlement();
    await s.reopenApi();
    const approval = (
      await s.authority()
    ).json() as HybridEnvelope<HybridConversationAuthority>;
    const report = s.exportEvents(approval, ["revoked-workspace"]);
    expect(
      (
        await control("/platform/tenants/default/workspace-approval", {
          revision: 1,
          state: "revoked",
          reference: "synthetic-revocation",
          expires_at: now + 600,
          reason: "Synthetic external revocation",
        })
      ).statusCode,
    ).toBe(200);
    try {
      expect((await s.authority()).statusCode).toBe(403);
      expect((await s.request("", report)).statusCode).toBe(403);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int AS n FROM servinexa_hybrid_settlement_events WHERE runtime_id=$1",
            [s.pin.scope.runtimeId],
          )
        ).rows[0].n,
      ).toBe(0);
      expect((await retrieve(next)).release).toBeNull();
    } finally {
      await s.close();
    }
  });
});

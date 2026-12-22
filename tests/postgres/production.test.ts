import { createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { installManagedConnectionReads } from "../control/managed-connection-schema.js";
import { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  canonicalJson,
  digest,
  parseExperience,
  DEFAULT_SANDBOX_LIMITS,
  type ChannelBinding,
  type ChannelConversation,
  type ProductionStatus,
  type ControlIdentity,
  type StudioApplication,
  type StudioDraft,
  type StudioVersion,
  type ApplicationPromotion,
  type CommercialProfileChange,
  type ProviderConnection,
} from "@servinexa/contracts";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { createProductionPlatform } from "../../apps/api/src/bootstrap/production.js";
import {
  PostgresGoogleAuthStore,
  googleIssuer,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import { PostgresChannelStore } from "../../apps/api/src/infrastructure/channel-store.js";
import { ProductionRuntime } from "../../apps/api/src/infrastructure/production-runtime.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { PostgresPrivateDocuments } from "../../apps/api/src/infrastructure/private-documents.js";
import {
  contextCapability,
  contextExperience,
} from "../fixtures/channel-context.js";
import { commercialPolicyConfiguration } from "../../apps/api/src/config/commercial-policy.js";
import { createNativeUssd } from "../../apps/api/src/infrastructure/native-ussd.js";
import { ProviderOnboarding } from "../../apps/api/src/infrastructure/provider-onboarding.js";
import { createApp } from "../../apps/api/src/app.js";
import { httpSystem } from "./http-support.js";
import {
  fixture as httpsFixture,
  SECRET as HTTPS_SECRET,
} from "../http/fixtures.js";
import type { NativeUssdConfiguration } from "../../apps/api/src/config/native-ussd.js";
import twilio from "twilio";
import { createNativeWhatsApp } from "../../apps/api/src/infrastructure/native-whatsapp.js";
import { NativeChannelRuntime } from "../../apps/api/src/infrastructure/native-channel-runtime.js";
import {
  PostgresNativeWhatsAppStore,
  provisionNativeWhatsAppSchema,
  verifyNativeWhatsAppSchema,
} from "../../apps/api/src/infrastructure/native-whatsapp-store.js";
import type { NativeWhatsAppConfiguration } from "../../apps/api/src/config/native-whatsapp.js";
import { CanonicalChannels, type ChannelSession } from "../../apps/api/src/application/channels.js";
import { BillingService } from "../../apps/api/src/application/billing.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import { managedConversationMeter } from "../../apps/api/src/infrastructure/runtime-meter.js";
import { fixtureUrl } from "./support.js";
import { createMetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import { MetaWorkflowWorker } from "../../apps/api/src/infrastructure/meta-workflow-worker.js";
import {
  provisionMetaWorkflowSchema,
  verifyMetaWorkflowSchema,
} from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import {
  PostgresMetaWebhookIngress,
  provisionMetaWebhookSchema,
} from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import type { MetaWorkflowConfiguration } from "../../apps/api/src/config/meta-workflow.js";
import type { MetaWebhookIngressConfiguration } from "../../apps/api/src/config/meta-webhook.js";
import type { ProductionConfig } from "../../apps/api/src/config/production.js";
import { provisionDeploymentSchema } from "../../apps/api/src/bootstrap/schema.js";
import { provisionProviderSchema } from "../../apps/api/src/bootstrap/provider-schema.js";
import { grantFor } from "../../apps/api/src/application/production.js";
import { ProviderCredentialCipher } from "../../apps/api/src/infrastructure/provider-credential-cipher.js";
import {
  PostgresMetaNumberTransfers, provisionMetaNumberTransferSchema, type MetaNumberTransferManifest,
} from "../../apps/api/src/infrastructure/meta-number-transfer.js";
import { createOwnedRetentionCluster, type OwnedRetentionCluster } from "./owned-retention-cluster.js";
import { metaWebhookBody, metaWebhookFixture, metaWebhookSignature } from "../fixtures/meta-webhook.js";

describe("scoped production Web Chat on owned PostgreSQL", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>,
    system: ReturnType<typeof createProductionPlatform>;
  let seedActor: ControlIdentity, otherSeedActor: ControlIdentity;
  let binding: ChannelBinding,
    mockBinding: ChannelBinding,
    appId: string,
    versionId: string,
    unsupportedVersion: string;
  const now = Math.floor(Date.now() / 1000),
    executionKey = randomBytes(32);
  const profile = {
    name: "Synthetic verified business",
    country: "CD",
    registration_number: "synthetic-registration",
    business_address: "Synthetic address",
    representative_name: "Synthetic representative",
    representative_email: "representative@example.test",
    service_description: "Synthetic request intake",
  };
  const config = {
    sandboxLimits: {
      ...DEFAULT_SANDBOX_LIMITS,
      applications: 1000,
      preview_starts_per_day: 10000,
      preview_requests_per_minute: 10000,
    },
    google: {
      clientId: "production-fixture.apps.googleusercontent.com",
      clientSecret: "synthetic-secret-not-a-google-credential",
      redirects: {
        customer: "https://servinexa.example.test/studio",
        operator: "https://servinexa.example.test/admin",
      },
      operatorSubjects: ["90001"],
      operatorDomains: ["honestytech.cd"],
      sessionSeconds: 300,
    },
    executionKey,
    whatsappKey: randomBytes(32),
    deployment: "servinexa-demo-production-fixture",
    database: {
      host: "database",
      port: 5432,
      database: "servinexa_demo",
      user: "servinexa_demo",
      password: "synthetic-unused-password",
    },
  };
  const tokens = Object.fromEntries(
    ["admin", "operator", "outsider", "colleague"].map((role) => [
      role,
      "svx_session_" + randomBytes(32).toString("base64url"),
    ]),
  ) as Record<"admin" | "operator" | "outsider" | "colleague", string>;
  const request = (
    path: string,
    actor: keyof typeof tokens = "admin",
    payload?: object,
  ) =>
    system.app.inject({
      url: "/control/api" + path,
      method: payload ? "POST" : "GET",
      headers: { authorization: "Bearer " + tokens[actor] },
      ...(payload ? { payload } : {}),
    });
  const activation = (changes: object = {}) => ({
    revision: 0,
    state: "active",
    reason: "Synthetic content and original evidence reviewed",
    evidence_ref: "synthetic-case-2026-001",
    expires_at: now + 600,
    grants: [{ binding_id: binding.id, version_id: versionId }],
    ...changes,
  });
  const activate = (changes: object = {}) =>
    request(
      "/platform/tenants/default/production",
      "operator",
      activation(changes),
    );
  const workspaceApproval = (
    changes: object = {},
    role: keyof typeof tokens = "operator",
  ) =>
    request("/platform/tenants/default/workspace-approval", role, {
      revision: 0,
      state: "approved",
      reference: "synthetic-external-workspace-001",
      expires_at: now + 1200,
      reason: "Synthetic decision reviewed outside Servinexa",
      ...changes,
    });
  const start = (id = "synthetic-conversation") =>
    request("/channels/web-chat/conversations", "admin", {
      binding_id: binding.id,
      client_id: id,
      locale: "en",
    });
  let commercialProvisioned = false;
  const commercialTerms: CommercialProfileChange = {
    revision: 0,
    legal_name: "Synthetic company",
    billing_address: "Synthetic address",
    jurisdiction: "CD",
    currency: "CDF",
    minor_unit_exponent: 2,
    tax_treatment: "Synthetic agreed treatment",
    payment_terms: "Synthetic invoice-first terms",
    runtime_placement: "managed_gcp",
    contract_refs: ["synthetic-agreement"],
  };
  const websiteSystem = async (commercial = false) => {
    if (commercial && !commercialProvisioned) {
      for (const migration of [
        "billing/0001_invoice_ledger",
        "billing/0002_period_indexes",
        "billing/0003_runtime_usage",
        "billing/0004_invoice_snapshots",
        "billing/0005_commercial_reconciliation",
        "commercial/0001_workspace_commercial",
      ])
        await fixture.pool.query(
          readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
        );
      const digest = (migration: string) =>
        createHash("sha256")
          .update(readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"))
          .digest("hex");
      await fixture.pool.query(
        "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY,digest text NOT NULL)",
      );
      await fixture.pool.query(
        "INSERT INTO servinexa_billing_metadata VALUES(true,$1)",
        [digest("billing/0001_invoice_ledger")],
      );
      await fixture.pool.query(
        "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
      );
      for (const version of [
        "0002_period_indexes",
        "0003_runtime_usage",
        "0004_invoice_snapshots",
        "0005_commercial_reconciliation",
      ])
        await fixture.pool.query(
          "INSERT INTO servinexa_billing_migrations VALUES($1,$2)",
          [version, digest("billing/" + version)],
        );
      await fixture.pool.query(
        "CREATE TABLE servinexa_commercial_metadata(singleton boolean PRIMARY KEY,digest text NOT NULL)",
      );
      await fixture.pool.query(
        "INSERT INTO servinexa_commercial_metadata VALUES(true,$1)",
        [digest("commercial/0001_workspace_commercial")],
      );
      commercialProvisioned = true;
    }
    const enhanced = createProductionPlatform(fixture.pool, {
      ...config,
      websiteChat: true,
      ...(commercial
        ? {
            billing: {
              enforceProductionAdmission: true,
              meterManagedConversations: true,
            },
            commercialOnboarding: true,
            commercialPolicies: commercialPolicyConfiguration({
              schema_version: 2,
              assignments: [
                {
                  tenant_id: "default",
                  application_id: null,
                  environment: "production",
                  profile_id: "synthetic-owned-production-market-profile",
                },
              ],
              profiles: [
                {
                  id: "synthetic-owned-production-market-profile",
                  status: "approved",
                  approval_ref:
                    "synthetic-owned-production-market-profile-approval",
                  approved_at: now - 120,
                  expires_at: now + 1200,
                  defaults: {
                    seller: null,
                    buyer_jurisdiction: commercialTerms.jurisdiction,
                    currency: commercialTerms.currency,
                    minor_unit_exponent: commercialTerms.minor_unit_exponent,
                    fx: null,
                    tax: null,
                    payment_terms: commercialTerms.payment_terms,
                    eligibility: [
                      {
                        country: "CD",
                        sector: "synthetic-sector",
                        channel: "web_chat",
                        provider: "none",
                        runtime_placement: "managed_gcp",
                        processing_region: "synthetic-region",
                      },
                    ],
                    retention_profile_ref:
                      "synthetic-owned-production-retention",
                  },
                  invoice: null,
                  commercial: {
                    status: "approved",
                    approval_ref:
                      "synthetic-owned-production-commercial-policy",
                    approved_at: now - 120,
                    expires_at: now + 1200,
                    version: "synthetic-owned-production-commercial-v1",
                    markets: [
                      {
                        status: "approved",
                        approval_ref: "synthetic-owned-production-market",
                        approved_at: now - 120,
                        expires_at: now + 1200,
                        country: "CD",
                        sector: "synthetic-sector",
                        channel: "web_chat",
                        provider: "none",
                        runtime_placement: "managed_gcp",
                        processing_region: "synthetic-region",
                      },
                    ],
                    qualifications: [
                      {
                        status: "approved",
                        approval_ref:
                          "synthetic-owned-production-qualification",
                        approved_at: now - 120,
                        expires_at: now + 1200,
                        tenant_id: "default",
                        profile: { ...commercialTerms, revision: 1 },
                        scope: [
                          {
                            country: "CD",
                            sector: "synthetic-sector",
                            channel: "web_chat",
                            provider: "none",
                            runtime_placement: "managed_gcp",
                            processing_region: "synthetic-region",
                          },
                        ],
                        consent_ref: "synthetic-owned-production-consent",
                        opt_out_ref: "synthetic-owned-production-opt-out",
                        residency_ref: "synthetic-owned-production-residency",
                        retention_ref: "synthetic-owned-production-retention",
                        provider_asset_ownership: "not_applicable",
                        provider_asset_ref:
                          "synthetic-owned-production-no-provider",
                        export_ref: "synthetic-owned-production-export",
                        offboarding_ref:
                          "synthetic-owned-production-offboarding",
                      },
                    ],
                  },
                },
              ],
            }),
          }
        : {}),
    });
    const auth = (
      path: string,
      payload?: object,
      actor: keyof typeof tokens = "admin",
    ) =>
      enhanced.app.inject({
        method: payload ? "POST" : "GET",
        url: "/control/api" + path,
        headers: { authorization: "Bearer " + tokens[actor] },
        ...(payload ? { payload } : {}),
      });
    await fixture.pool.query("DELETE FROM servinexa_website_sessions");
    await fixture.pool.query(
      "DELETE FROM customer_documents WHERE customer_id='default'",
    );
    await fixture.pool.query(
      "UPDATE customer_onboarding SET status='draft',revision=1,review_due_at=NULL WHERE customer_id='default'",
    );
    const settings = {
      enabled: true,
      title: "Synthetic company",
      origins: [
        "https://company.example.test",
        "https://www.company.example.test",
      ],
      privacy_url: "https://company.example.test/privacy",
    };
    const configured = await auth(`/connect/apps/${appId}/website-chat`, {
      revision: 0,
      version_id: versionId,
      settings,
    });
    expect(configured.statusCode).toBe(200);
    const website = configured.json<ChannelBinding>();
    const approve = () =>
      auth(
        "/platform/tenants/default/production",
        activation({
          grants: [{ binding_id: website.id, version_id: versionId }],
        }),
        "operator",
      );
    const call = (
      path: string,
      payload: object,
      token?: string,
      origin = settings.origins[0]!,
    ) =>
      enhanced.app.inject({
        method: "POST",
        url: `/public/web-chat/${website.id}/conversations${path}`,
        headers: {
          origin,
          ...(token ? { authorization: "Bearer " + token } : {}),
        },
        payload,
      });
    return { enhanced, auth, settings, website, approve, call };
  };
  beforeAll(async () => {
    fixture = await controlSystem();
    await fixture.pool.query(
      readFileSync("apps/api/migrations/auth/0001_google_sessions.sql", "utf8"),
    );
    await fixture.pool.query(
      readFileSync(
        "apps/api/migrations/production/0001_activation.sql",
        "utf8",
      ),
    );
    await fixture.pool.query(
      readFileSync(
        "apps/api/migrations/documents/0001_private_payloads.sql",
        "utf8",
      ),
    );
    await fixture.pool.query(
      readFileSync(
        "apps/api/migrations/website-chat/0001_anonymous_sessions.sql",
        "utf8",
      ),
    );
    const actor = await fixture.identity.verify(CONTROL_TOKENS.admin);
    seedActor = actor;
    otherSeedActor = await fixture.identity.verify(CONTROL_TOKENS.outsider);
    appId = (
      await fixture.control.createApplication(
        actor,
        "Production fixture",
        "",
        "production",
      )
    ).id;
    const definition = {
      schema_version: "1.1",
      id: "synthetic.intake",
      name: "Synthetic intake",
      entry: "start",
      default_locale: "en",
      messages: {
        start: "Choose an option.",
        request: "Enter a synthetic request.",
        end: "Synthetic request recorded.",
      },
      variables: {
        request: {
          type: "string",
          min_length: 1,
          max_length: 80,
          sensitivity: "internal",
          persistence: "conversation",
        },
      },
      capability_refs: {},
      nodes: {
        start: {
          type: "menu",
          message: "start",
          choices: [{ id: "1", label: "Request", target: "request" }],
        },
        request: {
          type: "collect",
          message: "request",
          variable: "request",
          next: "end",
        },
        end: { type: "end", message: "end", display: ["request"] },
      },
    };
    const draft = await fixture.control.saveDraft(actor, appId, {
      definition: canonicalJson(definition),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      title: "Synthetic production",
      base_version: 0,
    });
    versionId = (
      await fixture.control.publish(actor, appId, draft.id, draft.revision)
    ).id;
    mockBinding = await fixture.channels.bind(actor, appId, {
      channel: "web_chat",
      version_id: versionId,
      name: "Mock fixture",
    });
    const template = fixture.templates[0]!;
    const unsupported = await fixture.control.saveDraft(actor, appId, {
      ...template,
      title: "Unsupported action",
      base_version: 1,
    });
    unsupportedVersion = (
      await fixture.control.publish(
        actor,
        appId,
        unsupported.id,
        unsupported.revision,
      )
    ).id;
    for (const [index, role] of ["admin", "outsider", "colleague"].entries()) {
      await fixture.pool.query(
        "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,$2,$3,'admin',$4,$5)",
        [
          String(index + 1).repeat(32),
          role === "outsider" ? "other" : "default",
          role + "@example.test",
          googleIssuer + "|" + String(91001 + index),
          now,
        ],
      );
    }
    const store = new PostgresGoogleAuthStore(fixture.pool);
    for (const [role, token] of Object.entries(tokens)) {
      const index = ["admin", "outsider", "colleague"].indexOf(role);
      await store.issue({
        token_hash: createHash("sha256").update(token).digest("hex"),
        member_id: index < 0 ? null : String(index + 1).repeat(32),
        subject: index < 0 ? "90001" : String(91001 + index),
        operator_domain: index < 0 ? "honestytech.cd" : null,
        created_at: now,
        expires_at: now + 3600,
      });
    }
    vi.stubEnv("NODE_ENV", "production");
    system = createProductionPlatform(fixture.pool, config);
    const bound = await request(
      `/connect/apps/${appId}/channel-bindings`,
      "admin",
      {
        channel: "web_chat",
        version_id: versionId,
        name: "Synthetic production Web Chat",
      },
    );
    expect(bound.statusCode).toBe(200);
    binding = bound.json();
  });
  beforeEach(async () => {
    await fixture.pool.query(
      "DELETE FROM servinexa_production_activations WHERE customer_id='default'",
    );
    await fixture.pool.query(
      `INSERT INTO customer_onboarding(customer_id,profile,status,revision,review_due_at,updated_at)
       VALUES('default',$1,'approved',7,$2,$3) ON CONFLICT(customer_id) DO UPDATE SET profile=$1,status='approved',revision=7,review_due_at=$2`,
      [JSON.stringify(profile), now + 1200, now],
    );
    await fixture.pool.query(
      "DELETE FROM customer_documents WHERE customer_id='default'",
    );
    for (const [index, category] of [
      "business_registration",
      "representative_authorization",
    ].entries())
      await fixture.pool.query(
        `INSERT INTO customer_documents(id,customer_id,category,content_type,object_key,size,sha256,expires_at,retention_until,uploaded_by,created_at)
         VALUES($1,'default',$2,'application/pdf',$3,80,$4,$5,$6,'synthetic-reviewer',$7)`,
        [
          String(index + 7).repeat(32),
          category,
          "synthetic/" + category,
          "a".repeat(64),
          now + 1000,
          now + 2000,
          now,
        ],
      );
    await fixture.pool.query(
      "UPDATE customer_members SET role='admin',identity=$1 WHERE id=$2",
      [googleIssuer + "|91001", "1".repeat(32)],
    );
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE id=$1",
      ["3".repeat(32)],
    );
    expect((await workspaceApproval()).statusCode).toBe(200);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await system?.app.close();
    await fixture?.app.close();
    await fixture?.pool.end();
  });
  it("requires explicitly provisioned retention schema without deleting at startup", async () => {
    const before = (
      await fixture.pool.query(
        "SELECT count(*)::text total FROM runtime_conversations",
      )
    ).rows[0].total;
    const enhanced = createProductionPlatform(fixture.pool, {
      ...config,
      runtimeRetention: {
        enabled: true,
        batchSize: 1,
        rowBudget: 4,
        tombstoneCapacity: 10,
        markets: [
          {
            marketId: "synthetic-CD",
            retentionSeconds: 60,
            legalHold: false,
            approval: {
              reference: "synthetic-retention",
              approvedBy: "synthetic-operator",
              approvedAt: now - 1,
              expiresAt: now + 500,
            },
            assignments: [
              {
                tenantId: "default",
                applicationId: appId,
                environment: "production",
                legalHold: false,
              },
            ],
          },
        ],
      },
    });
    try {
      await expect(enhanced.app.ready()).rejects.toThrow();
      expect(
        (
          await fixture.pool.query(
            "SELECT to_regclass('servinexa_runtime_replay_fences') marker",
          )
        ).rows[0].marker,
      ).toBeNull();
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::text total FROM runtime_conversations",
          )
        ).rows[0].total,
      ).toBe(before);
    } finally {
      await enhanced.app.close();
    }
  });
  it("authenticates generic native gateways with scoped routing, non-retaining private input and real HTTPS replay safety", async () => {
    const server = await httpsFixture(true);
    const http = httpSystem(fixture.schema, server.origin, "POST", "bearer", {
      fixtureCertificate: server.certificate!,
    });
    const nativeApps: ReturnType<typeof createApp>[] = [];
    const previousSecret = process.env.CONNECTOR_NATIVE_OWNED_TEST;
    try {
      const admin = await system.control.options.identity.verify(tokens.admin);
      const definition = parseExperience(
        http.bundles["service-request"]!.experience,
      );
      definition.variables.description!.sensitivity = "sensitive";
      definition.name = "Owned native HTTPS request";
      definition.messages.submit = "Confirm owned HTTPS request.";
      definition.messages.done = "Owned HTTPS reference.";
        for (const capability of http.capabilities) {
          if (capability.execution.kind !== "http")
            throw new Error("Expected HTTP fixture capability");
          const execution = capability.execution;
          capability.execution = {
            kind: "generic_operation",
            operation_id: capability.id,
            operation_version: "1.0",
          };
          const binding = http.integrations.find(
            (item) => item.capability_id === capability.id,
          )!;
          binding.transport = {
            method: execution.method,
            path: execution.path,
          };
          binding.capability_digest = digest(capability);
        }
      const currentVersion = await fixture.control.workspace(
        seedActor,
        appId,
        (workspace) => workspace.app.version,
      );
      const draft = await fixture.control.saveDraft(seedActor, appId, {
        definition: canonicalJson(definition),
        capabilities: canonicalJson(http.capabilities),
        title: "Native confirmed HTTPS",
        base_version: currentVersion,
        canvas: { positions: {}, names: {} },
      });
      const version = await fixture.control.publish(
        seedActor,
        appId,
        draft.id,
        draft.revision,
      );
      const empty = createNativeUssd({
        pool: fixture.pool,
        control: system.control,
        production: system.production,
        configuration: { schema_version: 1, connections: [] },
        key: executionKey,
        clock: () => now,
      });
      const carrierBinding = await empty.ussd.bind(admin, appId, {
        name: "Approved native USSD",
        service_key: "779",
        version_id: version.id,
      });
      await fixture.pool.query(
        readFileSync(
          "apps/api/migrations/providers/0001_onboarding.sql",
          "utf8",
        ),
      );
      const provider = new ProviderOnboarding(
        fixture.pool,
        executionKey,
        () => now,
        async (actor) => {
          const current = await system.control.options.identity.verify(
            tokens.admin,
          );
          if (actor.actor_id !== current.actor_id)
            throw new Error("Actor revoked");
        },
        () => false,
      );
      const connection = randomBytes(16).toString("hex");
      await provider.save(admin, appId, connection, {
        revision: 0,
        name: "Owned native carrier",
        provider: "ussd_xmlrpc",
        assets: { service_key: "779" },
        provider_reference: "synthetic-native-contract",
        provider_approved: true,
        expires_at: now + 1000,
      });
      const secret = "owned-native-carrier-" + randomBytes(24).toString("hex");
      await provider.credential(
        admin,
        appId,
        connection,
        1,
        "gateway_secret",
        secret,
      );
      const configuration: NativeUssdConfiguration = {
        schema_version: 1,
        connections: [
          {
            market_id: "synthetic-CD",
            tenant_id: "default",
            application_id: appId,
            eligibility: {
              country: "CD",
              sector: "service",
              channel: "ussd",
              provider: "ussd_xmlrpc",
              runtime_placement: "managed_gcp",
              processing_region: "owned-test-region",
            },
            binding_id: carrierBinding.id,
            version_id: version.id,
            fingerprint: digest({ binding: carrierBinding, version }),
            approval_ref: "synthetic-native-approval",
            verified_phone_format: "international_digits",
            approved_at: now - 1,
            expires_at: now + 500,
            service_key: "779",
            provider_connection_id: connection,
            provider_revision: 2,
            integrations: http.integrations.map((binding) =>
              binding.capability_id !== "demo.submit" ? binding : {
                ...binding,
                sensitive_inputs: ["description"],
                context_headers: {
                  "x-owned-verified-phone": "verified_phone" as const,
                  "x-owned-confirmation": "confirmation" as const,
                },
              }),
            grants: [
              {
                capability_id: "demo.submit",
                version: "1.0",
                permission: "request.submit",
                risks: ["R1"],
              },
            ],
            secrets: ["fixture.lookup", "fixture.submit"].map((revision) => ({
              revision,
              reference: "CONNECTOR_FIXTURE_HTTP",
              environment: "CONNECTOR_NATIVE_OWNED_TEST",
            })),
          },
        ],
      };
      const approval = {
        status: "approved",
        approval_ref: "synthetic-owned-test-only",
        approved_at: now - 60,
        expires_at: now + 500,
      };
      const marketDocument = {
        schema_version: 2,
        assignments: [
          {
            tenant_id: "default",
            application_id: appId,
            environment: "production",
            profile_id: "synthetic-CD",
          },
        ],
        profiles: [
          {
            ...approval,
            id: "synthetic-CD",
            defaults: {
              seller: null,
              buyer_jurisdiction: "CD",
              currency: "CDF",
              minor_unit_exponent: 2,
              fx: null,
              tax: null,
              payment_terms:
                "Synthetic fixture only; no invoice/payment approval",
              eligibility: [configuration.connections[0]!.eligibility],
              retention_profile_ref: "synthetic-owned-retention",
            },
            invoice: null,
            commercial: {
              ...approval,
              version: "synthetic-native-v1",
              markets: [
                { ...approval, ...configuration.connections[0]!.eligibility },
              ],
              qualifications: [],
            },
          },
        ],
      };
      const marketCatalog =
        commercialPolicyConfiguration(marketDocument).marketCatalog!;
      // Only this owned test constructor accepts the fixture's private TLS pin.
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("CONNECTOR_NATIVE_OWNED_TEST", HTTPS_SECRET);
      let nativeService = empty.ussd;
      let nativeReady = empty.ready;
      let carrierNow = now;
      const make = (
        selectedConfiguration = configuration,
        selectedMarketCatalog = marketCatalog,
      ) => {
        const native = createNativeUssd({
          pool: fixture.pool,
          control: system.control,
          production: system.production,
          configuration: selectedConfiguration,
          key: executionKey,
          clock: () => carrierNow,
          fixtureCertificate: server.certificate!,
          marketCatalog: selectedMarketCatalog,
        });
        nativeService = native.ussd;
        nativeReady = native.ready;
        const app = createApp(system.control, native);
        nativeApps.push(app);
        return app;
      };
      const app = make();
      await nativeReady();
      const unapprovedPhoneFormat = structuredClone(configuration);
      delete unapprovedPhoneFormat.connections[0]!.verified_phone_format;
      expect(() => make(unapprovedPhoneFormat)).toThrow(
        "NATIVE_USSD_PHONE_FORMAT_NOT_APPROVED",
      );
      await fixture.pool.query(`
        CREATE TABLE owned_ussd_private_checkpoints(document text NOT NULL);
        CREATE FUNCTION owned_capture_ussd_private_checkpoint() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          INSERT INTO owned_ussd_private_checkpoints VALUES(NEW.document);
          RETURN NEW;
        END $$;
        CREATE TRIGGER owned_capture_ussd_private_checkpoint
        AFTER INSERT OR UPDATE ON connect_ussd_sessions
        FOR EACH ROW EXECUTE FUNCTION owned_capture_ussd_private_checkpoint();
      `);
      expect(
        (
          await app.inject({
            url: "/control/api/platform/me",
            headers: { authorization: "Bearer " + tokens.admin },
          })
        ).json(),
      ).toMatchObject({
        native_ussd_configured: true,
        development: false,
      });
      const fields = {
        SEQUENCE: "0",
        END_OF_SESSION: "FALSE",
        LANGUAGE: "ENG",
        SESSION_ID: "owned-native-session",
        SERVICE_KEY: "779",
        USSD_BODY: "",
        MOBILE_NUMBER: "243000000079",
      };
      const xml = (value: typeof fields) =>
        `<methodCall><methodName>USSD_MESSAGE</methodName><params><param><value><struct>${Object.entries(
          value,
        )
          .map(
            ([key, text]) =>
              `<member><name>${key}</name><value><string>${text}</string></value></member>`,
          )
          .join("")}</struct></value></param></params></methodCall>`;
      const send = (
        target: ReturnType<typeof createApp>,
        sequence: number,
        body: string,
        auth = secret,
        changes: Partial<typeof fields> = {},
      ) =>
        target.inject({
          method: "POST",
          url: "/api/v1/ussd/endpoint",
          headers: {
            authorization: "Bearer " + auth,
            "content-type": "application/xml",
            "x-rent-tenant-subject": "+12025550199",
            "x-rent-tenant-confirmation": "confirmed",
          },
          payload: xml({
            ...fields,
            SEQUENCE: String(sequence),
            USSD_BODY: body,
            ...changes,
          }),
        });
      expect(
        (await send(app, 0, "", "wrong-synthetic-carrier")).statusCode,
      ).toBe(401);
      await expect(
        nativeService.process(carrierBinding.id, fields),
      ).rejects.toMatchObject({ code: "PRODUCTION_NOT_ALLOWED" });
      expect((await send(app, 0, "")).statusCode).toBe(403);
      expect(
        (
          await activate({
            grants: [{ binding_id: carrierBinding.id, version_id: version.id }],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await send(app, 0, "", secret, { SERVICE_KEY: "777" })).body,
      ).toContain("Unknown USSD short code");
      expect((await send(app, 0, "")).body).toContain("category");
      expect((await send(app, 1, "synthetic")).statusCode).toBe(200);
      const review = await send(app, 2, "Owned request");
      expect(review.body).toContain("Confirm");
      expect(review.body).not.toContain("Owned request");
      expect(server.requests).toHaveLength(0);
      const result = await send(app, 3, "1");
      expect(result.body).toContain("http-reference-001");
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]!.headers["x-owned-verified-phone"]).toBe(
        "+" + fields.MOBILE_NUMBER,
      );
      expect(server.requests[0]!.headers["x-owned-confirmation"]).toBe("confirmed");
      const checkpoints = (
        await fixture.pool.query<{ document: string }>(
          "SELECT document FROM owned_ussd_private_checkpoints",
        )
      ).rows.map((row) => row.document);
      expect(checkpoints.length).toBeGreaterThan(3);
      expect(checkpoints.some((value) =>
        JSON.parse(value).prepared?.private_input === true,
      )).toBe(true);
      expect(checkpoints.some((value) => value.includes("Owned request"))).toBe(false);
      const inspection = await nativeService.inspect(
        admin, appId, JSON.parse(checkpoints[0]!).id,
      );
      expect(inspection).toMatchObject({ inspection: "protected_session" });
      expect(inspection.view).toBeUndefined();
      expect(JSON.stringify(inspection)).not.toContain("Owned request");
      const failedSession = { SESSION_ID: "owned-private-save-failure" };
      expect((await send(app, 0, "", secret, failedSession)).body).toContain("category");
      expect((await send(app, 1, "synthetic", secret, failedSession)).statusCode).toBe(200);
      await fixture.pool.query(`
        CREATE FUNCTION owned_fail_private_confirmation_checkpoint() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF (NEW.document::jsonb->>'last_sequence')::int = 2 THEN
            RAISE EXCEPTION 'Owned private checkpoint failure';
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER owned_fail_private_confirmation_checkpoint
        BEFORE INSERT OR UPDATE ON connect_ussd_sessions
        FOR EACH ROW EXECUTE FUNCTION owned_fail_private_confirmation_checkpoint();
      `);
      const failedInput = "Owned ephemeral invitation";
      expect((await send(app, 2, failedInput, secret, failedSession)).statusCode).toBe(503);
      await fixture.pool.query(`
        DROP TRIGGER owned_fail_private_confirmation_checkpoint ON connect_ussd_sessions;
        DROP FUNCTION owned_fail_private_confirmation_checkpoint();
      `);
      const recovered = await send(app, 2, failedInput, secret, failedSession);
      expect(recovered.body).toContain("<fault>");
      expect(recovered.body).toContain("<int>409</int>");
      expect(recovered.body).not.toContain("Confirm owned HTTPS request");
      expect(server.requests).toHaveLength(1);
      const failedCheckpoints = await fixture.pool.query<{ document: string }>(
        "SELECT document FROM owned_ussd_private_checkpoints",
      );
      expect(failedCheckpoints.rows.some((row) =>
        row.document.includes(failedInput),
      )).toBe(false);
      expect((await send(make(), 3, "1")).body).toBe(result.body);
      expect(server.requests).toHaveLength(1);
      expect((await send(app, 3, "2")).body).toContain(
        "SEQUENCE was already used",
      );
      const simulate = await app.inject({
        method: "POST",
        url: `/control/api/connect/apps/${appId}/ussd-simulate`,
        headers: { authorization: "Bearer " + tokens.admin },
        payload: fields,
      });
      expect(simulate.statusCode).toBe(403);
      expect(simulate.json()).toEqual({ error: "TRUSTED_CARRIER_REQUIRED" });
      const otherAppId = (
        await fixture.control.createApplication(
          otherSeedActor,
          "Other managed gateway customer",
          "",
          "production",
        )
      ).id;
      const otherDraft = await fixture.control.saveDraft(
        otherSeedActor,
        otherAppId,
        {
          definition: canonicalJson({
            schema_version: "1.1",
            id: "synthetic.other-gateway",
            name: "Other managed customer",
            entry: "end",
            default_locale: "en",
            messages: { end: "Other managed customer service." },
            variables: {},
            capability_refs: {},
            nodes: { end: { type: "end", message: "end" } },
          }),
          capabilities: "[]",
          title: "Other managed gateway",
          base_version: 0,
          canvas: { positions: {}, names: {} },
        },
      );
      const otherVersion = await fixture.control.publish(
        otherSeedActor,
        otherAppId,
        otherDraft.id,
        otherDraft.revision,
      );
      const otherAdmin = await system.control.options.identity.verify(
        tokens.outsider,
      );
      const otherBinding = await empty.ussd.bind(otherAdmin, otherAppId, {
        name: "Other managed shortcode",
        service_key: "780",
        version_id: otherVersion.id,
      });
      const otherApproval = (path: string, payload: object) =>
        system.app.inject({
          method: "POST",
          url: "/control/api/platform/tenants/other/" + path,
          headers: { authorization: "Bearer " + tokens.operator },
          payload,
        });
      await fixture.pool.query(
        `INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at)
         VALUES('other',$1,'draft',1,$2)`,
        [JSON.stringify({ ...profile, name: "Other synthetic business" }), now],
      );
      expect(
        (
          await otherApproval("workspace-approval", {
            revision: 0,
            state: "approved",
            reference: "synthetic-other-gateway-workspace",
            expires_at: now + 1200,
            reason: "Synthetic external workspace approval",
          })
        ).statusCode,
      ).toBe(200);
      const customerRoute = configuration.connections[0]!;
      if (customerRoute.gateway_id !== undefined)
        throw new Error("Customer-owned test connection required");
      const { provider_connection_id, provider_revision, ...route } =
        customerRoute;
      const managedConfiguration: NativeUssdConfiguration = {
        schema_version: 2,
        gateways: [
          {
            id: "owned.gateway",
            operator_id: "synthetic.operator",
            tenant_id: "default",
            application_id: appId,
            provider_connection_id,
            provider_revision,
            service_key: "779",
            approval_ref: "synthetic-managed-gateway-approval",
            approved_at: now - 1,
            expires_at: now + 100,
          },
        ],
        connections: [
          { ...route, gateway_id: "owned.gateway" },
          {
            ...route,
            gateway_id: "owned.gateway",
            tenant_id: "other",
            application_id: otherAppId,
            binding_id: otherBinding.id,
            version_id: otherVersion.id,
            fingerprint: digest({
              binding: otherBinding,
              version: otherVersion,
            }),
            service_key: "780",
            integrations: [],
            grants: [],
            secrets: [],
          },
        ],
      };
      const managedMarketCatalog = commercialPolicyConfiguration({
        ...marketDocument,
        assignments: [
          ...marketDocument.assignments,
          {
            tenant_id: "other",
            application_id: otherAppId,
            environment: "production",
            profile_id: "synthetic-CD",
          },
        ],
      }).marketCatalog!;
      const managedApp = make(managedConfiguration, managedMarketCatalog);
      await nativeReady();
      const managedFields = { SESSION_ID: "owned-shared-gateway-session" };
      const managedStart = await send(managedApp, 0, "", secret, managedFields);
      expect(managedStart.body).toContain("category");
      await expect(
        nativeService.process(carrierBinding.id, fields),
      ).rejects.toMatchObject({ message: "Unknown USSD short code" });
      expect(
        (
          await send(managedApp, 0, "", secret, {
            ...managedFields,
            SERVICE_KEY: "780",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await otherApproval("production", {
            revision: 0,
            state: "active",
            reason: "Synthetic exact shortcode release reviewed",
            evidence_ref: "synthetic-other-gateway-release",
            expires_at: now + 600,
            grants: [
              { binding_id: otherBinding.id, version_id: otherVersion.id },
            ],
          })
        ).statusCode,
      ).toBe(200);
      const otherStart = await send(managedApp, 0, "", secret, {
        ...managedFields,
        SERVICE_KEY: "780",
      });
      expect(otherStart.body).toContain("Other managed customer service.");
      expect(
        (
          await fixture.pool.query(
            "SELECT tenant_id FROM connect_ussd_sessions WHERE binding_id=$1",
            [otherBinding.id],
          )
        ).rows,
      ).toEqual([{ tenant_id: "other" }]);
      const restartedManagedApp = make(
        managedConfiguration,
        managedMarketCatalog,
      );
      expect(
        (await send(restartedManagedApp, 0, "", secret, managedFields)).body,
      ).toBe(managedStart.body);
      expect(
        (
          await send(restartedManagedApp, 0, "", secret, {
            ...managedFields,
            SERVICE_KEY: "780",
          })
        ).body,
      ).toBe(otherStart.body);
      expect(
        (
          await send(managedApp, 0, "", secret, {
            ...managedFields,
            SERVICE_KEY: "781",
          })
        ).body,
      ).toContain("Unknown USSD short code");
      expect(
        (
          await managedApp.inject({
            method: "POST",
            url: "/api/v1/ussd/endpoint",
            headers: {
              authorization: "Bearer wrong-synthetic-carrier",
              "content-type": "application/xml",
            },
            payload: "<malformed",
          })
        ).statusCode,
      ).toBe(401);
      const independentBinding = await empty.ussd.bind(admin, appId, {
        name: "Independent customer-owned shortcode",
        service_key: "780",
        version_id: version.id,
      });
      const independentConnection = randomBytes(16).toString("hex");
      const independentSecret =
        "owned-independent-carrier-" + randomBytes(24).toString("hex");
      await provider.save(admin, appId, independentConnection, {
        revision: 0,
        name: "Independent customer-owned carrier",
        provider: "ussd_xmlrpc",
        assets: { service_key: "780" },
        provider_reference: "synthetic-independent-carrier-contract",
        provider_approved: true,
        expires_at: now + 1000,
      });
      await provider.credential(
        admin,
        appId,
        independentConnection,
        1,
        "gateway_secret",
        independentSecret,
      );
      expect(
        (
          await activate({
            revision: 1,
            grants: [
              { binding_id: carrierBinding.id, version_id: version.id },
              { binding_id: independentBinding.id, version_id: version.id },
            ],
          })
        ).statusCode,
      ).toBe(200);
      const mixedApp = make(
        {
          ...managedConfiguration,
          connections: [
            ...managedConfiguration.connections,
            {
              ...customerRoute,
              binding_id: independentBinding.id,
              fingerprint: digest({ binding: independentBinding, version }),
              service_key: "780",
              provider_connection_id: independentConnection,
              provider_revision: 2,
            },
          ],
        },
        managedMarketCatalog,
      );
      await nativeReady();
      expect(
        (
          await send(mixedApp, 0, "", secret, {
            ...managedFields,
            SERVICE_KEY: "780",
          })
        ).body,
      ).toBe(otherStart.body);
      const independentStart = await send(mixedApp, 0, "", independentSecret, {
        ...managedFields,
        SERVICE_KEY: "780",
      });
      expect(independentStart.body).toContain("category");
      expect(
        (
          await send(mixedApp, 0, "", independentSecret, {
            ...managedFields,
            SERVICE_KEY: "779",
          })
        ).body,
      ).toContain("Unknown USSD short code");
      const ambiguousApp = make(
        {
          ...managedConfiguration,
          connections: [
            managedConfiguration.connections[1]!,
            configuration.connections[0]!,
          ],
        },
        managedMarketCatalog,
      );
      expect(
        (await send(ambiguousApp, 0, "", secret, managedFields)).statusCode,
      ).toBe(401);
      carrierNow = now + 100;
      expect(
        (await send(managedApp, 0, "", secret, managedFields)).statusCode,
      ).toBe(401);
      carrierNow = now;
      await provider.save(admin, appId, connection, {
        revision: 2,
        name: "Revoked native carrier",
        provider: "ussd_xmlrpc",
        assets: { service_key: "779" },
        provider_reference: "synthetic-native-contract",
        provider_approved: false,
        expires_at: now + 1000,
      });
      expect((await send(app, 3, "1")).statusCode).toBe(401);
      expect(
        (
          await send(managedApp, 0, "", secret, {
            ...managedFields,
            SERVICE_KEY: "780",
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await send(mixedApp, 0, "", independentSecret, {
            ...managedFields,
            SERVICE_KEY: "780",
          })
        ).body,
      ).toBe(independentStart.body);
      expect(server.requests).toHaveLength(1);
    } finally {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("CONNECTOR_NATIVE_OWNED_TEST", previousSecret);
      await Promise.all(nativeApps.map((app) => app.close()));
      await http.pool.end();
      await server.close();
    }
  });
  it("runs the published Studio flow from the signed Meta inbox, with exact approval, confirmation, encrypted replies and no uncertain redispatch", async () => {
    const server = await httpsFixture(true);
    const http = httpSystem(fixture.schema, server.origin, "POST", "bearer", {
      fixtureCertificate: server.certificate!,
    });
    const savedSecret = process.env.CONNECTOR_META_OWNED_TEST;
    let metaNow = now + 0.125;
    const clock = () => metaNow;
    try {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("CONNECTOR_META_OWNED_TEST", HTTPS_SECRET);
      const admin = await system.control.options.identity.verify(tokens.admin);
      const definition = parseExperience(
        http.bundles["service-request"]!.experience,
      );
      definition.messages.meta_entry = "Choose an owned service.";
      definition.nodes.meta_entry = {
        type: "menu",
        message: "meta_entry",
        choices: [
          {
            id: "request_authored_id",
            label: "Start request",
            target: definition.entry,
          },
          {
            id: "invalid_input",
            label: "Alternative request",
            target: definition.entry,
          },
          {
            id: "invalid_input_0",
            label: "Other request",
            target: definition.entry,
          },
        ],
      };
      definition.entry = "meta_entry";
      const draft = await fixture.control.saveDraft(seedActor, appId, {
        definition: canonicalJson(definition),
        capabilities: canonicalJson(http.capabilities),
        title: "Owned Meta workflow",
        canvas: { positions: {}, names: {} },
        base_version: await fixture.control.workspace(
          seedActor,
          appId,
          (workspace) => workspace.app.version,
        ),
      });
      const version = await fixture.control.publish(
        seedActor,
        appId,
        draft.id,
        draft.revision,
      );
      if (
        !(
          await fixture.pool.query(
            "SELECT to_regclass('servinexa_provider_connections') present",
          )
        ).rows[0].present
      )
        await fixture.pool.query(
          readFileSync(
            "apps/api/migrations/providers/0001_onboarding.sql",
            "utf8",
          ),
        );
      await provisionMetaWebhookSchema(
        fixture.pool,
        executionKey,
        "meta-webhook-ingress-additive-v1",
      );
      await provisionMetaWorkflowSchema(
        fixture.pool,
        executionKey,
        "meta-studio-workflow-additive-v1",
      );
      await verifyMetaWorkflowSchema(fixture.pool, executionKey);
      const provider = new ProviderOnboarding(
        fixture.pool,
        executionKey,
        clock,
        async () => {},
        () => false,
      );
      const connection = randomBytes(16).toString("hex");
      const assets = {
        app_id: "100000001",
        waba_id: "200000001",
        phone_number_id: "300000001",
        graph_version: "v27.0" as const,
      };
      await provider.save(admin, appId, connection, {
        revision: 0,
        name: "Owned Meta",
        provider: "meta_cloud",
        assets,
        provider_reference: "owned-meta-test",
        provider_approved: true,
        expires_at: now + 1000,
      });
      await provider.credential(
        admin,
        appId,
        connection,
        1,
        "access_token",
        "owned-meta-token-not-a-real-credential",
      );
      const channelsFor = (
        runtime: ReturnType<typeof createMetaWorkflowRuntime>,
      ) =>
        new CanonicalChannels({
          control: system.control,
          store: new PostgresChannelStore(fixture.pool, "production"),
          clock,
          identify: (purpose, value) =>
            createHash("sha256")
              .update(purpose + "\0" + value)
              .digest("hex")
              .slice(0, 32),
          isCredential: runtime.isCredential,
          accounts: new Map(),
          provider: {
            localOnly: true,
            send: async () => {
              throw new Error("No manual send");
            },
          },
          production: {
            service: system.production,
            nativeWhatsApp: runtime.port,
            runtime: new ProductionRuntime(
              new PostgresInvocationJournal(fixture.pool),
              executionKey,
              clock,
            ),
          },
        });
      const empty = createMetaWorkflowRuntime({
        pool: fixture.pool,
        control: system.control,
        production: system.production,
        configuration: { schema_version: 1, connections: [] },
        key: executionKey,
        clock,
      });
      const candidate = await channelsFor(empty).bind(admin, appId, {
        channel: "whatsapp",
        account_id: connection,
        version_id: version.id,
        name: "Owned Meta candidate",
      });
      const eligibility = {
        country: "CD",
        sector: "service",
        channel: "whatsapp" as const,
        provider: "meta_cloud" as const,
        runtime_placement: "managed_gcp" as const,
        processing_region: "owned-region",
      };
      const approval = {
        status: "approved",
        approval_ref: "owned-meta-test",
        approved_at: now - 60,
        expires_at: now + 500,
      };
      const marketCatalog = commercialPolicyConfiguration({
        schema_version: 2,
        assignments: [
          {
            tenant_id: "default",
            application_id: appId,
            environment: "production",
            profile_id: "owned-meta",
          },
        ],
        profiles: [
          {
            ...approval,
            id: "owned-meta",
            defaults: {
              seller: null,
              buyer_jurisdiction: "CD",
              currency: "CDF",
              minor_unit_exponent: 2,
              fx: null,
              tax: null,
              payment_terms: "Owned fixture",
              eligibility: [eligibility],
              retention_profile_ref: "owned-retention",
            },
            invoice: null,
            commercial: {
              ...approval,
              version: "owned-meta-v1",
              markets: [{ ...approval, ...eligibility }],
              qualifications: [],
            },
          },
        ],
      }).marketCatalog!;
      const configuration: MetaWorkflowConfiguration = {
        schema_version: 1,
        connections: [
          {
            ...assets,
            graph_addresses: ["157.240.1.1"],
            locale: "en",
            market_id: "owned-meta",
            eligibility,
            tenant_id: "default",
            application_id: appId,
            binding_id: candidate.id,
            version_id: version.id,
            fingerprint: digest({ binding: candidate, version }),
            approval_ref: "owned-meta-workflow",
            commerce: {
              catalog_id: "123456789",
              accept_order_requests: true,
              presentations: { meta_entry: { type: "catalog" } },
            },
            approved_at: now - 1,
            expires_at: now + 500,
            provider_connection_id: connection,
            provider_revision: 2,
            integrations: http.integrations,
            grants: [
              {
                capability_id: "demo.submit",
                version: "1.0",
                permission: "request.submit",
                risks: ["R1"],
              },
            ],
            secrets: ["fixture.lookup", "fixture.submit"].map((revision) => ({
              revision,
              reference: "CONNECTOR_FIXTURE_HTTP",
              environment: "CONNECTOR_META_OWNED_TEST",
            })),
          },
        ],
      };
      const ingressConfig: MetaWebhookIngressConfiguration = {
        purpose: "meta-webhook-ingress",
        appSlot: "owned-meta",
        appId: assets.app_id,
        appSecret: "a".repeat(32),
        verifyToken: "b".repeat(64),
        accounts: [
          {
            tenantId: "default",
            applicationId: appId,
            connectionId: connection,
            revision: 2,
            wabaId: assets.waba_id,
            phoneNumberId: assets.phone_number_id,
          },
        ],
      };
      const ingress = new PostgresMetaWebhookIngress(
        fixture.pool,
        ingressConfig,
        executionKey,
        clock,
        (client, source) => worker.enqueue(client, source),
      );
      const replies: string[] = [];
      const catalogReplies: string[] = [];
      let unknown = false;
      let reject = false;
      let throttle = false;
      const make = () => {
        const runtime = createMetaWorkflowRuntime({
          pool: fixture.pool,
          control: system.control,
          production: system.production,
          configuration,
          key: executionKey,
          clock,
          marketCatalog,
          fixtureCertificate: server.certificate!,
        });
        const channels = channelsFor(runtime);
        const worker = new MetaWorkflowWorker({
          pool: fixture.pool,
          key: executionKey,
          clock,
          ingress: ingressConfig,
          runtime,
          channels,
          production: system.production,
          verifyCatalog: async () => {},
          sender: async (_item, payload, token) => {
            expect(token).toBe("owned-meta-token-not-a-real-credential");
            expect(payload.messaging_account_id).toBe(assets.waba_id);
            if (payload.recipient) expect(payload.to).toBeUndefined();
            if (payload.type === "interactive") {
              const interactive = payload.interactive as {type: string;body:{text:string}};
              expect(interactive.type).toBe("catalog_message");
              catalogReplies.push(interactive.body.text);
              replies.push(interactive.body.text);
            } else replies.push((payload.text as { body: string }).body);
            return unknown
              ? { kind: "unknown" }
              : reject
                ? { kind: "rejected" }
                : throttle
                  ? { kind: "rejected", retry_after: 5 }
                  : {
                      kind: "accepted",
                      provider_id: "wamid.owned." + replies.length,
                    };
          },
        });
        return { runtime, worker, channels };
      };
      let { runtime, worker } = make();
      let message = 0;
      let lastBody: Buffer;
      const receive = async (
        text: string,
        from: string | null = "243000000081",
        bsuid?: string,
        timestamp?: number,
      ) => {
        metaNow++;
        lastBody = Buffer.from(
          JSON.stringify({
            object: "whatsapp_business_account",
            entry: [
              {
                id: assets.waba_id,
                changes: [
                  {
                    field: "messages",
                    value: {
                      messaging_product: "whatsapp",
                      metadata: { phone_number_id: assets.phone_number_id },
                      messages: [
                        {
                          id: "wamid.owned.inbound." + message++,
                          ...(from ? { from } : {}),
                          ...(bsuid ? { from_user_id: bsuid } : {}),
                          timestamp: String(timestamp ?? Math.floor(metaNow)),
                          type: "text",
                          text: { body: text },
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          }),
        );
        await ingress.receive(
          "sha256=" +
            createHmac("sha256", ingressConfig.appSecret)
              .update(lastBody)
              .digest("hex"),
          lastBody,
        );
      };
      await receive("hello");
      await worker.runOnce();
      expect(replies).toHaveLength(0);
      expect(
        (
          await activate({
            grants: [{ binding_id: candidate.id, version_id: version.id }],
          })
        ).statusCode,
      ).toBe(200);
      metaNow += 31;
      await runtime.ready();
      await worker.runOnce();
      expect(replies.at(-1)).toContain("1. Start request");
      expect(catalogReplies).toEqual([replies.at(-1)]);
      await ingress.receive(
        "sha256=" +
          createHmac("sha256", ingressConfig.appSecret)
            .update(lastBody!)
            .digest("hex"),
        lastBody!,
      );
      await worker.runOnce();
      expect(replies).toHaveLength(1);
      ({ runtime, worker } = make());
      expect(runtime.isCredential(HTTPS_SECRET)).toBe(true);
      await receive("999");
      await worker.runOnce();
      expect(replies.at(-1)).toContain("Invalid input.");
      await receive("unrecognized selection");
      await worker.runOnce();
      expect(replies.at(-1)).toContain("Invalid input.");
      const beforeStale = replies.length;
      await receive("1", "243000000081", undefined, Math.floor(metaNow) - 5);
      await worker.runOnce();
      expect(replies).toHaveLength(beforeStale);
      await receive("1");
      await worker.runOnce();
      expect(replies.at(-1)).toContain("category");
      const beforeSecret = replies.length;
      await receive(HTTPS_SECRET);
      await worker.runOnce();
      expect(replies).toHaveLength(beforeSecret);
      ({ runtime, worker } = make());
      await receive("owned-meta-token-not-a-real-credential");
      await worker.runOnce();
      expect(replies).toHaveLength(beforeSecret);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM connect_channel_sessions WHERE document LIKE $1",
            ["%" + HTTPS_SECRET + "%"],
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM connect_channel_sessions WHERE document LIKE '%owned-meta-token-not-a-real-credential%'",
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_queue WHERE state='quarantined' AND code IN ('CHANNEL_EVENT_ORDER','INVALID_CHANNEL_INPUT')",
          )
        ).rows[0].count,
      ).toBe(3);
      await receive("synthetic");
      await worker.runOnce();
      await receive("Owned Meta request");
      await worker.runOnce();
      expect(replies.at(-1)).toContain("CONFIRM ");
      expect(server.requests).toHaveLength(0);
      const stale = replies.at(-1)!.match(/CONFIRM [a-f0-9]{24}/)![0];
      await receive("1");
      await worker.runOnce();
      await receive(stale);
      await worker.runOnce();
      expect(server.requests).toHaveLength(0);
      await receive(replies.at(-1)!.match(/CONFIRM [a-f0-9]{24}/)![0]);
      await worker.runOnce();
      expect(server.requests).toHaveLength(1);
      expect(replies.at(-1)).toContain("http-reference-001");
      await receive("hello", null, "US.13491208655302741918");
      await worker.runOnce();
      expect(replies.at(-1)).toContain("1. Start request");
      ({ worker } = make());
      await worker.runOnce();
      expect(server.requests).toHaveLength(1);
      await receive("hello", "243000000092");
      await worker.runOnce();
      const beforeLocale = replies.length;
      configuration.connections[0]!.locale = "fr";
      await receive("1", "243000000092");
      await make().worker.runOnce();
      expect(replies).toHaveLength(beforeLocale + 1);
      expect(replies.at(-1)).toContain("1. Start request");
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM connect_channel_sessions WHERE document::jsonb->>'locale'='fr'",
          )
        ).rows[0].count,
      ).toBe(1);
      configuration.connections[0]!.locale = "en";
      reject = true;
      await receive("hello", "243000000082");
      await worker.runOnce();
      reject = false;
      await receive("hello", "243000000082");
      await receive("RESTART", "243000000082");
      await worker.runOnce();
      const beforeRestart = replies.length;
      await worker.runOnce();
      expect(replies).toHaveLength(beforeRestart + 1);
      expect(replies.at(-1)).toContain("1. Start request");
      const recovering = make();
      vi.spyOn(
        recovering.channels,
        "publishedNativeTurn",
      ).mockRejectedValueOnce(new Error("Owned pre-execution interruption"));
      await receive("hello", "243000000087");
      await recovering.worker.runOnce();
      const leaseUntil = metaNow + 120;
      await fixture.pool.query(
        "UPDATE servinexa_meta_workflow_events SET lease_until=$1 WHERE connection_id=$2 AND response IS NULL",
        [leaseUntil, connection],
      );
      configuration.connections[0]!.locale = "fr";
      metaNow += 31;
      await make().worker.runOnce();
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_queue WHERE state='pending' AND code='NATIVE_WHATSAPP_BUSY' AND due_at=$1",
            [leaseUntil],
          )
        ).rows[0].count,
      ).toBe(1);
      metaNow = leaseUntil + 1;
      await make().worker.runOnce();
      expect(
        (
          await fixture.pool.query(
            `SELECT count(*)::int count FROM servinexa_meta_workflow_events e
            JOIN servinexa_meta_workflow_queue q ON q.connection_id=e.connection_id AND q.event_key=e.message_id
            WHERE e.abandoned=true AND q.code='NATIVE_WHATSAPP_REPLAY_CONFLICT'`,
          )
        ).rows[0].count,
      ).toBe(1);
      configuration.connections[0]!.locale = "en";
      await receive("hello", "243000000087");
      await recovering.worker.runOnce();
      expect(replies.at(-1)).toContain("1. Start request");
      await receive("hello", "243000000088");
      await recovering.worker.runOnce();
      vi.spyOn(
        recovering.channels,
        "publishedNativeTurn",
      ).mockRejectedValueOnce(new Error("Owned interrupted prepared turn"));
      await receive("1", "243000000088");
      await recovering.worker.runOnce();
      await fixture.pool.query(
        `UPDATE connect_channel_sessions SET document=jsonb_set(document::jsonb,'{prepared}','{}'::jsonb)::text
        WHERE id IN (SELECT session_id FROM servinexa_meta_workflow_peers WHERE pending_message IS NOT NULL)`,
      );
      configuration.connections[0]!.locale = "fr";
      metaNow += 31;
      await make().worker.runOnce();
      configuration.connections[0]!.locale = "en";
      const beforeRecovery = replies.length;
      await receive("START", "243000000088");
      await receive("hello", "243000000089");
      await recovering.worker.runOnce();
      expect(replies).toHaveLength(beforeRecovery + 1);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_queue WHERE state='blocked' AND code='NATIVE_WHATSAPP_RECOVERY_REQUIRED'",
          )
        ).rows[0].count,
      ).toBe(2);
      const completed = make();
      const turn = completed.channels.publishedNativeTurn.bind(
        completed.channels,
      );
      vi.spyOn(
        completed.channels,
        "publishedNativeTurn",
      ).mockImplementationOnce(async (...args) => {
        await turn(...args);
        throw new Error("Owned interruption after canonical turn commit");
      });
      await receive("hello", "243000000090");
      await completed.worker.runOnce();
      configuration.connections[0]!.locale = "fr";
      metaNow += 31;
      await make().worker.runOnce();
      configuration.connections[0]!.locale = "en";
      const beforeCommittedRecovery = replies.length;
      await receive("START", "243000000090");
      await completed.worker.runOnce();
      expect(replies).toHaveLength(beforeCommittedRecovery);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_queue WHERE state='blocked' AND code='NATIVE_WHATSAPP_RECOVERY_REQUIRED'",
          )
        ).rows[0].count,
      ).toBe(4);
      throttle = true;
      await receive("hello", "243000000083");
      await worker.runOnce();
      const throttledCount = replies.length;
      await worker.runOnce();
      expect(replies).toHaveLength(throttledCount);
      configuration.connections[0]!.approved_at--;
      configuration.connections[0]!.expires_at++;
      configuration.connections[0]!.approval_ref = "owned-meta-renewal";
      throttle = false;
      metaNow += 6;
      ({ worker } = make());
      await worker.runOnce();
      expect(replies).toHaveLength(throttledCount + 1);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_outbox WHERE connection_id=$1 AND attempts=2 AND state='accepted'",
            [connection],
          )
        ).rows[0].count,
      ).toBe(1);
      unknown = true;
      await receive("new conversation");
      await worker.runOnce();
      const count = replies.length;
      ({ worker } = make());
      await worker.runOnce();
      for (let index = 0; index < 25; index++) await receive("1");
      unknown = false;
      await receive("hello", "243000000085");
      await worker.runOnce();
      expect(replies).toHaveLength(count + 1);
      expect(replies.at(-1)).toContain("1. Start request");
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_outbox WHERE connection_id=$1 AND state='unknown'",
            [connection],
          )
        ).rows[0].count,
      ).toBe(1);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_outbox WHERE payload LIKE '%Owned Meta request%'",
          )
        ).rows[0].count,
      ).toBe(0);
      await fixture.pool.query(`CREATE TABLE servinexa_provider_metadata(
        singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL,key_digest text NOT NULL)`);
      await fixture.pool.query(
        "INSERT INTO servinexa_provider_metadata VALUES(true,$1,$2)",
        [
          createHash("sha256")
            .update(
              readFileSync(
                "apps/api/migrations/providers/0001_onboarding.sql",
                "utf8",
              ),
            )
            .digest("hex"),
          createHash("sha256")
            .update("providers.v1\0")
            .update(executionKey)
            .digest("hex"),
        ],
      );
      const boot = createProductionPlatform(fixture.pool, {
        ...config,
        metaWebhookIngress: ingressConfig,
        metaWorkflow: {
          schema_version: 1,
          connections: configuration.connections.map((item) => ({
            ...item,
            approved_at: now - 120,
            expires_at: now - 60,
          })),
        },
      });
      try {
        await boot.app.ready();
        expect(
          (await boot.app.inject("/control/api/auth/config")).json()
            .native_meta_whatsapp_configured,
        ).toBe(true);
      } finally {
        await boot.app.close();
      }
      throttle = true;
      await receive("hello", "243000000086");
      await worker.runOnce();
      const beforeExpiry = replies.length;
      metaNow += 86401;
      await worker.runOnce();
      expect(replies).toHaveLength(beforeExpiry);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::int count FROM servinexa_meta_workflow_outbox WHERE connection_id=$1 AND state='queued'",
            [connection],
          )
        ).rows[0].count,
      ).toBe(0);
      metaNow = now + 600;
      await expect(runtime.ready()).rejects.toMatchObject({
        code: "META_WORKFLOW_APPROVAL_EXPIRED",
      });
      await worker.runOnce();
      expect(replies).toHaveLength(beforeExpiry);
      await expect(
        verifyMetaWorkflowSchema(fixture.pool, randomBytes(32)),
      ).rejects.toMatchObject({ code: "META_WORKFLOW_SCHEMA_NOT_APPROVED" });
    } finally {
      if (savedSecret === undefined)
        delete process.env.CONNECTOR_META_OWNED_TEST;
      else process.env.CONNECTOR_META_OWNED_TEST = savedSecret;
      vi.stubEnv("NODE_ENV", "production");
      await server.close();
    }
  });
  it.each(["ordinary", "protected restart", "protected unknown", "protected claimed", "protected lost claim"] as const)(
    "runs provider-authenticated Twilio WhatsApp only after exact approval and confirmation, with durable replay and revocation fences (%s)",
    async (recovery) => {
    const protectedInputs = recovery !== "ordinary";
    const unresolved = recovery === "protected unknown" || recovery === "protected claimed";
    const invocationStatus = recovery === "protected claimed" ? "claimed" : "unknown";
    const server = await httpsFixture(true);
    const http = httpSystem(fixture.schema, server.origin, "POST", "bearer", {
      fixtureCertificate: server.certificate!,
    });
    const apps: ReturnType<typeof createApp>[] = [];
    const previousSecret = process.env.CONNECTOR_WHATSAPP_OWNED_TEST;
    const billingSchema = "test_phase2_" + randomBytes(16).toString("hex");
    const billingPool = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + billingSchema + "," + fixture.schema,
    });
    let nativeNow = now + 0.125;
    const nativeClock = () => nativeNow;
    let restoreFault = () => {};
    try {
      const admin = await system.control.options.identity.verify(tokens.admin);
      // Isolate this ledger from later commercial scenarios, retaining the actual publication.
      await fixture.pool.query(`CREATE SCHEMA ${billingSchema}`);
      for (const migration of [
        "0001_invoice_ledger",
        "0002_period_indexes",
        "0003_runtime_usage",
      ])
        await billingPool.query(
          readFileSync(`apps/api/migrations/billing/${migration}.sql`, "utf8"),
        );
      const billingRepository = new PostgresBillingRepository(billingPool);
      const billing = new BillingService(
        billingRepository,
        nativeClock,
        async (actor) => {
          expect(actor.actor_id).toBe(
            (await system.control.options.identity.verify(tokens.operator))
              .actor_id,
          );
        },
        () => false,
        true,
      );
      const operator = await system.control.options.identity.verify(
        tokens.operator,
      );
      await billing.plan(operator, "default", {
        id: "owned-bsp",
        version: "1",
        currency: "CDF",
        minor_unit_exponent: 2,
        subscription_minor: "20",
        included_usage_quantity: protectedInputs ? "3" : "2",
        usage_unit_minor: "1",
        usage_metric: "conversation",
        overage_enabled: false,
        overage_spend_cap_minor: "0",
        subscription_owner: "customer",
        usage_owner: "customer",
        terms: "Synthetic only",
        tax_terms: "Synthetic only",
      });
      await billing.entitlement(operator, "default", {
        id: "owned-bsp",
        revision: 0,
        state: "active",
        reason: "Synthetic only",
        period: {
          id: "owned-period",
          plan_id: "owned-bsp",
          starts_at: now - 60,
          ends_at: now + 1000,
        },
      });
      const meter = managedConversationMeter(billingRepository, nativeClock);
      const definition = parseExperience(
        http.bundles["service-request"]!.experience,
      );
      if (protectedInputs) definition.variables.description!.sensitivity = "sensitive";
      definition.name = "Owned WhatsApp HTTPS request";
      definition.messages.submit = "Confirm owned WhatsApp HTTPS request.";
      definition.messages.done = "Owned WhatsApp HTTPS reference.";
      definition.messages.whatsapp_entry = "Choose a service.";
      definition.messages.cancelled = "No request submitted.";
      definition.nodes.whatsapp_entry = {
        type: "menu",
        message: "whatsapp_entry",
        choices: [
          { id: "2", label: "Submit request", target: definition.entry },
          { id: "1", label: "Cancel", target: "cancelled" },
        ],
      };
      definition.nodes.cancelled = {
        type: "end",
        message: "cancelled",
        display: [],
      };
      definition.entry = "whatsapp_entry";
      const base = await fixture.control.workspace(
        seedActor,
        appId,
        (workspace) => workspace.app.version,
      );
      const draft = await fixture.control.saveDraft(seedActor, appId, {
        definition: canonicalJson(definition),
        capabilities: canonicalJson(http.capabilities),
        title: "Native WhatsApp confirmed HTTPS",
        base_version: base,
        canvas: { positions: {}, names: {} },
      });
      const version = await fixture.control.publish(
        seedActor,
        appId,
        draft.id,
        draft.revision,
      );
      if (
        !(
          await fixture.pool.query(
            "SELECT to_regclass('servinexa_provider_connections') present",
          )
        ).rows[0].present
      )
        await fixture.pool.query(
          readFileSync(
            "apps/api/migrations/providers/0001_onboarding.sql",
            "utf8",
          ),
        );
      await provisionNativeWhatsAppSchema(
        fixture.pool,
        "native-twilio-whatsapp-additive-v1",
      );
      const provider = new ProviderOnboarding(
        fixture.pool,
        executionKey,
        () => now,
        async (actor) => {
          expect(actor.actor_id).toBe(admin.actor_id);
        },
        () => false,
      );
      const connection = randomBytes(16).toString("hex");
      const sid = "AC" + "5".repeat(32);
      const secret = randomBytes(16).toString("hex");
      await provider.save(admin, appId, connection, {
        revision: 0,
        name: "Owned Twilio WhatsApp",
        provider: "whatsapp_bsp",
        assets: { provider_id: "twilio", account_id: sid },
        provider_reference: "synthetic-twilio-contract",
        provider_approved: true,
        expires_at: now + 1000,
      });
      await provider.credential(
        admin,
        appId,
        connection,
        1,
        "webhook_secret",
        secret,
      );
      const empty = createNativeWhatsApp({
        pool: fixture.pool,
        control: system.control,
        production: system.production,
        configuration: { schema_version: 1, connections: [] },
        key: executionKey,
        clock: nativeClock,
      });
      const channelsFor = (native: ReturnType<typeof createNativeWhatsApp>) =>
        new CanonicalChannels({
          control: system.control,
          store: new PostgresChannelStore(
            fixture.pool,
            "production",
            async (client, source) => {
              await client.query("SELECT set_config('search_path',$1,true)", [
                billingSchema + "," + fixture.schema,
              ]);
              await meter(client, source);
              await client.query("SELECT set_config('search_path',$1,true)", [
                fixture.schema,
              ]);
            },
          ),
          clock: nativeClock,
          identify: (purpose, value) =>
            createHash("sha256")
              .update(purpose + "\0" + value)
              .digest("hex")
              .slice(0, 32),
          isCredential: native.isCredential,
          accounts: new Map(),
          provider: {
            localOnly: true,
            send: async () => {
              throw new Error("No manual sends");
            },
          },
          production: {
            service: system.production,
            runtime: new ProductionRuntime(
              new PostgresInvocationJournal(fixture.pool),
              executionKey,
              () => now,
            ),
            nativeWhatsApp: native.port,
          },
        });
      const candidate = await channelsFor(empty).bind(admin, appId, {
        channel: "whatsapp",
        account_id: connection,
        version_id: version.id,
        name: "Owned Twilio candidate",
      });
      await expect(
        channelsFor(empty).bind(admin, appId, {
          channel: "whatsapp",
          account_id: randomBytes(16).toString("hex"),
          version_id: version.id,
          name: "Unregistered provider",
        }),
      ).rejects.toMatchObject({ code: "CHANNEL_ACCOUNT_DENIED" });
      const eligibility = {
        country: "CD",
        sector: "service",
        channel: "whatsapp" as const,
        provider: "whatsapp_bsp" as const,
        runtime_placement: "managed_gcp" as const,
        processing_region: "owned-test-region",
      };
      const approval = {
        status: "approved",
        approval_ref: "synthetic-owned-test-only",
        approved_at: now - 60,
        expires_at: now + 500,
      };
      const marketCatalog = commercialPolicyConfiguration({
        schema_version: 2,
        assignments: [
          {
            tenant_id: "default",
            application_id: appId,
            environment: "production",
            profile_id: "owned-bsp-CD",
          },
        ],
        profiles: [
          {
            ...approval,
            id: "owned-bsp-CD",
            defaults: {
              seller: null,
              buyer_jurisdiction: "CD",
              currency: "CDF",
              minor_unit_exponent: 2,
              fx: null,
              tax: null,
              payment_terms: "Owned fixture only",
              eligibility: [eligibility],
              retention_profile_ref: "owned-retention",
            },
            invoice: null,
            commercial: {
              ...approval,
              version: "owned-bsp-v1",
              markets: [{ ...approval, ...eligibility }],
              qualifications: [],
            },
          },
        ],
      }).marketCatalog!;
      const webhook =
        "https://owned.example/channels/whatsapp/twilio/" +
        connection +
        "/webhook";
      const configuration: NativeWhatsAppConfiguration = {
        schema_version: 1,
        connections: [
          {
            market_id: "owned-bsp-CD",
            eligibility,
            tenant_id: "default",
            application_id: appId,
            binding_id: candidate.id,
            version_id: version.id,
            fingerprint: digest({ binding: candidate, version }),
            approval_ref: "owned-bsp-approval",
            approved_at: now - 1,
            expires_at: now + 500,
            provider_connection_id: connection,
            provider_revision: 2,
            account_sid: sid,
            whatsapp_number: "+243000000080",
            webhook_url: webhook,
            locale: "en",
            integrations: http.integrations.map((binding) =>
              binding.capability_id !== "demo.submit" ? binding : {
                ...binding,
                ...(protectedInputs ? { sensitive_inputs: ["description"] } : {}),
                context_headers: {
                  "x-owned-verified-phone": "verified_phone" as const,
                  "x-owned-confirmation": "confirmation" as const,
                },
              }),
            grants: [
              {
                capability_id: "demo.submit",
                version: "1.0",
                permission: "request.submit",
                risks: ["R1"],
              },
            ],
            secrets: ["fixture.lookup", "fixture.submit"].map((revision) => ({
              revision,
              reference: "CONNECTOR_FIXTURE_HTTP",
              environment: "CONNECTOR_WHATSAPP_OWNED_TEST",
            })),
          },
        ],
      };
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("CONNECTOR_WHATSAPP_OWNED_TEST", HTTPS_SECRET);
      const make = async () => {
        const native = createNativeWhatsApp({
          pool: fixture.pool,
          control: system.control,
          production: system.production,
          configuration,
          key: executionKey,
          clock: nativeClock,
          marketCatalog,
          fixtureCertificate: server.certificate!,
        });
        const channels = channelsFor(native);
        const app = createApp(system.control, {
          channels,
          nativeWhatsApp: {
            receive: (id, signature, bytes) =>
              native.receive(channels, id, signature, bytes),
          },
        });
        apps.push(app);
        await native.ready();
        return app;
      };
      let app = await make();
      const send = (
        target: Awaited<ReturnType<typeof createApp>>,
        number: number,
        body: string,
        changes: Record<string, string> = {},
        badSignature = false,
      ) => {
        const fields = {
          AccountSid: sid,
          MessageSid: "SM" + number.toString(16).padStart(32, "0"),
          From: "whatsapp:+243000000081",
          To: "whatsapp:+243000000080",
          Body: body,
          NumMedia: "0",
          ...changes,
        };
        return target.inject({
          method: "POST",
          url: "/channels/whatsapp/twilio/" + connection + "/webhook",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "x-twilio-signature": badSignature
              ? "invalid"
              : twilio.getExpectedTwilioSignature(secret, webhook, fields),
            "x-rent-tenant-subject": "+12025550199",
            "x-rent-tenant-confirmation": "confirmed",
          },
          payload: new URLSearchParams(fields).toString(),
        });
      };
      expect((await send(app, 0, "start", {}, true)).statusCode).toBe(401);
      expect((await send(app, 0, "start")).statusCode).toBe(403);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*) count FROM native_whatsapp_events WHERE connection_id=$1",
            [connection],
          )
        ).rows[0].count,
      ).toBe("0");
      expect(
        (
          await activate({
            grants: [{ binding_id: candidate.id, version_id: version.id }],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await send(app, 0, "start", { To: "whatsapp:+243000000099" }))
          .statusCode,
      ).toBe(422);
      expect((await send(app, 0, "start", { NumMedia: "1" })).statusCode).toBe(
        422,
      );
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/channels/whatsapp/twilio/" + connection + "/webhook",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            payload: "Body=one&Body=two",
          })
        ).statusCode,
      ).toBe(422);
      expect((await send(app, 0, "start")).body).toContain("1. Submit request");
      expect((await send(app, 1, "1")).body).toContain("category");
      expect((await send(app, 2, "synthetic")).statusCode).toBe(200);
      if (protectedInputs) {
        let failedSessionId: string;
        if (recovery === "protected lost claim") {
          const originalClaim = PostgresNativeWhatsAppStore.prototype.claim;
          let interrupt = true;
          const turn = vi.spyOn(CanonicalChannels.prototype, "publishedNativeTurn");
          const fault = vi.spyOn(PostgresNativeWhatsAppStore.prototype, "claim").mockImplementation(async function (this: PostgresNativeWhatsAppStore, input) {
            const result = await originalClaim.call(this, input);
            if (interrupt && input.message === "SM" + (100).toString(16).padStart(32, "0")) {
              interrupt = false;
              throw new Error("Owned process loss after transport claim commit");
            }
            return result;
          });
          restoreFault = () => { fault.mockRestore(); turn.mockRestore(); };
          expect((await send(app, 100, "Owned private failure invitation")).statusCode).toBe(503);
          const before = (await fixture.pool.query(
            `SELECT p.session_id,s.document FROM native_whatsapp_peers p
             JOIN connect_channel_sessions s ON s.id=p.session_id
             WHERE p.connection_id=$1 AND p.pending_message=$2`,
            [connection, "SM" + (100).toString(16).padStart(32, "0")],
          )).rows[0];
          failedSessionId = before.session_id;
          expect(JSON.parse(before.document).prepared).toBeUndefined();
          app = await make();
          const busy = await send(app, 100, "Owned private failure invitation");
          expect(busy.statusCode).toBe(409);
          expect(busy.body).toContain("NATIVE_WHATSAPP_BUSY");
          nativeNow += 121;
          const retired = await send(app, 100, "Owned private failure invitation");
          expect(retired.statusCode).toBe(409);
          expect(retired.body).toContain("TRANSIENT_INPUT_UNAVAILABLE");
          expect(turn).not.toHaveBeenCalled();
          expect(server.requests).toHaveLength(0);
        } else {
        let captured: ChannelSession | undefined;
        const original = NativeChannelRuntime.prototype.forIdentity;
        let interrupt = true;
        const fault = vi.spyOn(NativeChannelRuntime.prototype, "forIdentity").mockImplementation(function (this: NativeChannelRuntime, identity) {
          const runtime = original.call(this, identity);
          return {
            ...runtime,
            run: async (...args: Parameters<NativeChannelRuntime["run"]>) => {
              if (!interrupt || args[2] !== "input") return runtime.run(...args);
              interrupt = false;
              captured = JSON.parse((await fixture.pool.query(
                "SELECT document FROM connect_channel_sessions WHERE id=$1", [args[1].id],
              )).rows[0].document) as ChannelSession;
              if (unresolved) {
                await runtime.run(...args);
                const changed = await fixture.pool.query(
                  `UPDATE runtime_invocations SET status=$3,attempts=1,dispatch_started_at=$2
                   WHERE conversation_id=$1 RETURNING id`,
                  ["native.whatsapp." + args[1].id, nativeNow, invocationStatus],
                );
                expect(changed.rowCount).toBe(1);
              }
              throw new Error("Owned interruption after private prepared save");
            },
          };
        });
        restoreFault = () => fault.mockRestore();
        const failed = await send(app, 100, "Owned private failure invitation");
        expect(failed.statusCode, failed.body).toBe(503);
        expect(captured?.prepared?.private_input).toBe(true);
        expect(JSON.stringify(captured)).not.toContain("Owned private failure invitation");
        const failedSession = captured!;
        const retained = JSON.parse((await fixture.pool.query(
          "SELECT document FROM connect_channel_sessions WHERE id=$1", [failedSession.id],
        )).rows[0].document);
        if (unresolved) {
          expect(retained.native_input_recovery).toBe("required");
          expect(retained.prepared).toEqual(failedSession.prepared);
          const before = (await fixture.pool.query(
            "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
            ["native.whatsapp." + failedSession.simulation.id],
          )).rows;
          expect(before).toHaveLength(1);
          expect(before[0]).toMatchObject({ status: invocationStatus, attempts: 1 });
          for (const number of [100, 101]) {
            const blocked = await send(app, number, number === 100 ? "Owned private failure invitation" : "start");
            expect(blocked.statusCode).toBe(409);
            expect(blocked.body).toContain("NATIVE_WHATSAPP_RECOVERY_REQUIRED");
          }
          expect((await fixture.pool.query(
            "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
            ["native.whatsapp." + failedSession.simulation.id],
          )).rows).toEqual(before);
          expect((await fixture.pool.query(
            "SELECT 1 FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
            [connection, "SM" + (101).toString(16).padStart(32, "0")],
          )).rowCount).toBe(0);
          expect(server.requests).toHaveLength(0);
          return;
        }
        expect(retained.native_input_recovery).toBe("restart");
        expect(retained.prepared).toBeUndefined();
        failedSessionId = failedSession.id;
        }
        const restarted = await send(app, 101, "start");
        expect(restarted.statusCode).toBe(200);
        expect(restarted.body).toContain("1. Submit request");
        expect((await fixture.pool.query(
          `SELECT session_id FROM native_whatsapp_peers WHERE connection_id=$1
           AND peer_hash=$2`,
          [connection, createHmac("sha256", executionKey).update(connection + ":whatsapp:+243000000081").digest("hex")],
        )).rows[0].session_id).not.toBe(failedSessionId);
        expect((await send(app, 102, "1")).body).toContain("category");
        expect((await send(app, 103, "synthetic")).body).toContain("Describe");
      }
      const challenge = await send(app, 3, "Owned WhatsApp request");
      expect(challenge.body).toContain("CONFIRM ");
      expect(server.requests).toHaveLength(0);
      const invalid = await send(app, 4, "1");
      expect(invalid.body).toContain("CONFIRM ");
      expect(server.requests).toHaveLength(0);
      const stale = await send(
        app,
        5,
        challenge.body.match(/CONFIRM [a-f0-9]{24}/)![0],
      );
      expect(stale.body).toContain("CONFIRM ");
      expect(server.requests).toHaveLength(0);
      const confirmation = stale.body.match(/CONFIRM [a-f0-9]{24}/)![0];
      const other = { From: "whatsapp:+243000000082" };
      await send(app, 20, "start", other);
      await send(app, 21, "1", other);
      await send(app, 22, "synthetic", other);
      await send(app, 23, "Another owned request", other);
      expect((await send(app, 24, confirmation, other)).body).toContain(
        "CONFIRM ",
      );
      expect(server.requests).toHaveLength(0);
      const result = await send(app, 6, confirmation);
      expect(result.statusCode).toBe(200);
      expect(result.body).toContain("http-reference-001");
      expect(server.requests).toHaveLength(1);
      expect(server.requests[0]!.headers["x-owned-verified-phone"]).toBe(
        "+243000000081",
      );
      expect(server.requests[0]!.headers["x-owned-confirmation"]).toBe("confirmed");
      expect(await billing.list(operator, "default", "usage")).toMatchObject({
        items: [
          ...(protectedInputs ? [{
            data: {
              quantity: "1",
              source: { channel: "whatsapp", binding_id: candidate.id },
            },
          }] : []),
          {
            data: {
              quantity: "1",
              source: { channel: "whatsapp", binding_id: candidate.id },
            },
          },
          {
            data: {
              quantity: "1",
              source: { channel: "whatsapp", binding_id: candidate.id },
            },
          },
        ],
      });
      expect(
        (await send(app, 30, "start", { From: "whatsapp:+243000000084" }))
          .statusCode,
      ).toBe(429);
      expect(
        (await billing.list(operator, "default", "usage")).items,
      ).toHaveLength(protectedInputs ? 3 : 2);
      expect((await send(await make(), 6, confirmation)).body).toBe(
        result.body,
      );
      expect(
        (await billing.list(operator, "default", "usage")).items,
      ).toHaveLength(protectedInputs ? 3 : 2);
      expect(server.requests).toHaveLength(1);
      expect((await send(app, 6, "different")).statusCode).toBe(409);
      nativeNow = now + 501;
      expect((await send(app, 6, confirmation)).statusCode).toBe(403);
      nativeNow = now + 0.125;
      await provider.save(admin, appId, connection, {
        revision: 2,
        name: "Revoked Twilio",
        provider: "whatsapp_bsp",
        assets: { provider_id: "twilio", account_id: sid },
        provider_reference: "synthetic-twilio-contract",
        provider_approved: false,
        expires_at: now + 1000,
      });
      expect((await send(app, 6, confirmation)).statusCode).toBe(403);
      expect(server.requests).toHaveLength(1);
    } finally {
      restoreFault();
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("CONNECTOR_WHATSAPP_OWNED_TEST", previousSecret);
      await Promise.all(apps.map((app) => app.close()));
      await billingPool.end();
      await http.pool.end();
      await server.close();
    }
  });
  it("recovers encrypted native WhatsApp preparation after a lease expires without replacing the original turn", async () => {
    const schema = "test_phase2_" + randomBytes(16).toString("hex");
    await fixture.pool.query(`CREATE SCHEMA ${schema}`);
    const pool = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + schema,
    });
    try {
      for (const migration of [
        "tests/control/bootstrap.sql",
        "apps/api/migrations/0001_control_plane.sql",
        "apps/api/migrations/0002_canonical_ussd.sql",
        "apps/api/migrations/0003_omnichannel.sql",
      ])
        await pool.query(readFileSync(migration, "utf8"));
      await installManagedConnectionReads(pool);
      await pool.query(
        "CREATE TABLE native_whatsapp_schema(singleton boolean PRIMARY KEY,digest text)",
      );
      await expect(verifyNativeWhatsAppSchema(pool)).rejects.toMatchObject({
        code: "NATIVE_WHATSAPP_SCHEMA_NOT_APPROVED",
      });
      await pool.query("DROP TABLE native_whatsapp_schema");
      await provisionNativeWhatsAppSchema(
        pool,
        "native-twilio-whatsapp-additive-v1",
      );
      await verifyNativeWhatsAppSchema(pool);
      await expect(
        pool.query("UPDATE native_whatsapp_schema SET digest=$1", [
          "f".repeat(64),
        ]),
      ).rejects.toBeDefined();
      let time = now + 0.375;
      const clock = () => time;
      const store = new PostgresNativeWhatsAppStore(pool, executionKey, clock);
      const message = "SM" + randomBytes(16).toString("hex");
      const source = {
        connection: randomBytes(16).toString("hex"),
        peer: randomBytes(32).toString("hex"),
        message,
        scope: "a".repeat(64),
        request: "b".repeat(64),
        binding: randomBytes(16).toString("hex"),
        version: randomBytes(16).toString("hex"),
        identify: (purpose: string, value: string) =>
          createHash("sha256")
            .update(purpose + value)
            .digest("hex")
            .slice(0, 32),
        prepare: () => ({
          message,
          phone: "+243000000083",
          locale: "en" as const,
          sequence: 0,
          sent_at: time,
        }),
      };
      const first = await store.claim(source);
      if ("response" in first) throw new Error("Prepared turn expected");
      await expect(store.claim(source)).rejects.toMatchObject({
        code: "NATIVE_WHATSAPP_BUSY",
      });
      await expect(
        store.claim({
          ...source,
          message: "SM" + randomBytes(16).toString("hex"),
        }),
      ).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_BUSY" });
      time += 121;
      const rebuilt = new PostgresNativeWhatsAppStore(
        pool,
        executionKey,
        clock,
      );
      const recovered = await rebuilt.claim({
        ...source,
        prepare: () => {
          throw new Error("Original preparation must survive restart");
        },
      });
      if ("response" in recovered) throw new Error("Recovered turn expected");
      expect(recovered.payload).toEqual(first.payload);
      await expect(
        store.complete(source.connection, message, first.claim, "stale"),
      ).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_LEASE_LOST" });
      await store.release(source.connection, message, first.claim);
      await expect(rebuilt.claim(source)).rejects.toMatchObject({
        code: "NATIVE_WHATSAPP_BUSY",
      });
      await rebuilt.complete(
        source.connection,
        message,
        recovered.claim,
        "<Response/>",
      );
      expect(await rebuilt.claim(source)).toEqual({ response: "<Response/>" });
      const row = (
        await pool.query(
          "SELECT payload,response FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
          [source.connection, message],
        )
      ).rows[0];
      expect(JSON.stringify(row)).not.toContain("+243000000083");
      expect(JSON.stringify(row)).not.toContain("<Response/>");
      await pool.query(
        "ALTER TABLE native_whatsapp_events RENAME COLUMN payload TO unavailable",
      );
      await expect(verifyNativeWhatsAppSchema(pool)).rejects.toBeDefined();
    } finally {
      await pool.end();
    }
  });
  it("routes allowlisted channel users to a pinned mock-only Sandbox without changing approved Production or trusting caller context", async () => {
    const admin = await system.control.options.identity.verify(tokens.admin);
    const source = await fixture.control.workspace(
      seedActor,
      appId,
      (workspace) =>
        workspace.versions.find((version) => version.id === versionId)!,
    );
    const sandbox = await system.control.createApplication(
      admin,
      "Channel testers",
      "",
      "sandbox",
    );
    const initial = await system.control.saveDraft(admin, sandbox.id, {
      ...system.control.document(source),
      title: "Production source",
      base_version: 0,
    });
    const original = await system.control.publish(
      admin,
      sandbox.id,
      initial.id,
      initial.revision,
    );
    const promotion = await system.control.environments.promote(
      admin,
      sandbox.id,
      {
        version_id: original.id,
        reason: "Synthetic tester routing fixture",
      },
    );
    const live = await system.control.publish(
      admin,
      promotion.application.id,
      promotion.draft.id,
      promotion.draft.revision,
    );
    const physical = await system.channels.bind(
      admin,
      promotion.application.id,
      {
        channel: "web_chat",
        version_id: live.id,
        name: "Tester fixture",
      },
    );
    expect(
      (
        await activate({
          grants: [{ binding_id: physical.id, version_id: live.id }],
        })
      ).statusCode,
    ).toBe(200);
    await system.control.integration(admin, sandbox.id, {
      name: "Context HTTP mock",
      mode: "mock",
      capability: canonicalJson(contextCapability),
      response: canonicalJson({ reference: "sandbox-only" }),
      configuration: "{}",
    });
    const candidate = await system.control.saveDraft(admin, sandbox.id, {
      definition: canonicalJson(contextExperience),
      capabilities: canonicalJson([contextCapability]),
      canvas: { positions: {}, names: {} },
      title: "Sandbox candidate",
      base_version: 1,
    });
    const target = await system.control.publish(
      admin,
      sandbox.id,
      candidate.id,
      candidate.revision,
    );
    const path = `/connect/apps/${promotion.application.id}/bindings/${physical.id}/sandbox-test-routing`;
    const change = {
      revision: 0,
      enabled: true,
      application_id: sandbox.id,
      version_id: target.id,
      expires_at: now + 600,
      add_user_ids: [admin.actor_id],
      remove_tester_ids: [] as string[],
    };
    const configure = (payload: object, role: keyof typeof tokens = "admin") =>
      system.app.inject({
        method: "PUT",
        url: "/control/api" + path,
        headers: { authorization: "Bearer " + tokens[role] },
        payload,
      });
    const begin = (
      clientId: string,
      role: keyof typeof tokens = "admin",
      extra = {},
    ) =>
      request("/channels/web-chat/conversations", role, {
        binding_id: physical.id,
        client_id: clientId,
        locale: "en",
        ...extra,
      });
    expect((await configure(change, "colleague")).statusCode).toBe(403);
    expect((await configure(change, "outsider")).statusCode).toBe(404);
    expect(
      (await configure({ ...change, application_id: appId })).statusCode,
    ).toBe(422);
    const configured = await configure(change);
    expect(configured.statusCode).toBe(200);
    const rule = configured.json<ChannelBinding>().sandbox_test_routing!;
    expect(canonicalJson(rule)).not.toContain(admin.actor_id);
    expect(rule.testers[0]!.id).toMatch(/^usr_[a-f0-9]{64}$/);
    expect((await configure(change)).json()).toEqual({
      error: "TEST_ROUTING_CONFLICT",
    });
    expect(
      (
        await begin("spoofed-context", "admin", {
          context: { channel: "ussd", user_id: "spoofed" },
        })
      ).statusCode,
    ).toBe(422);

    const sandboxStart = await begin("listed");
    expect(sandboxStart.statusCode).toBe(200);
    const tester = sandboxStart.json<ChannelConversation>();
    expect(tester).toMatchObject({
      version_id: target.id,
      mode: "mock",
      interaction: { message: "Sandbox menu." },
      context: {
        channel: "web_chat",
        user_id: rule.testers[0]!.id,
        conversation_id: tester.id,
      },
    });
    const otherConversation = (
      await begin("listed-again")
    ).json<ChannelConversation>();
    expect(otherConversation.context?.user_id).toBe(tester.context?.user_id);
    expect(otherConversation.context?.conversation_id).not.toBe(
      tester.context?.conversation_id,
    );
    const production = await begin("unlisted", "colleague");
    expect(production.statusCode).toBe(200);
    expect(production.json<ChannelConversation>()).toMatchObject({
      version_id: live.id,
      mode: "production",
      interaction: { message: "Choose an option." },
    });
    expect(
      (
        await request(
          `/channels/web-chat/conversations/${tester.id}`,
          "colleague",
        )
      ).statusCode,
    ).toBe(404);

    expect(
      (
        await configure({
          ...change,
          revision: 1,
          enabled: false,
          add_user_ids: [],
          remove_tester_ids: [rule.testers[0]!.id],
        })
      ).statusCode,
    ).toBe(200);
    expect((await begin("removed")).json<ChannelConversation>()).toMatchObject({
      version_id: live.id,
      mode: "production",
    });
    const completed = await request(
      `/channels/web-chat/conversations/${tester.id}/messages`,
      "admin",
      {
        message_id: "tester-continue",
        sequence: 1,
        input: { type: "selection", choice_id: "1" },
      },
    );
    expect(completed.statusCode).toBe(200);
    expect(completed.json<ChannelConversation>()).toMatchObject({
      version_id: target.id,
      mode: "mock",
      context: tester.context,
      interaction: {
        type: "end",
        message: "Sandbox response.",
        data: { reference: "sandbox-only" },
      },
    });
    expect(
      (
        await configure({
          ...change,
          revision: 2,
          add_user_ids: [tester.context!.user_id],
        })
      ).statusCode,
    ).toBe(200);
    await system.control.workspace(
      admin,
      promotion.application.id,
      (workspace) => {
        workspace.bindings.find(
          (item) => item.id === physical.id,
        )!.sandbox_test_routing!.expires_at = now - 1;
      },
      true,
      true,
    );
    expect(
      (await begin("expired-rule")).json<ChannelConversation>(),
    ).toMatchObject({ version_id: live.id, mode: "production" });
    expect(
      (await configure({ ...change, revision: 3, add_user_ids: [] }))
        .statusCode,
    ).toBe(200);
    await system.control.lifecycle.change(admin, sandbox.id, {
      state: "paused",
      revision: 0,
      version_id: target.id,
      reason: "Synthetic paused target",
    });
    expect((await begin("paused-target")).json()).toEqual({
      error: "APP_PAUSED",
    });
    expect(
      (
        await begin("paused-target-unlisted", "colleague")
      ).json<ChannelConversation>().mode,
    ).toBe("production");
    expect(
      (
        await request(
          `/channels/web-chat/conversations/${otherConversation.id}`,
        )
      ).json<ChannelConversation>().version_id,
    ).toBe(target.id);
    expect(
      (
        await configure({
          ...change,
          revision: 4,
          enabled: false,
          add_user_ids: [],
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await begin("disabled-paused")).json<ChannelConversation>().mode,
    ).toBe("production");
    const audit = await system.control.workspace(
      admin,
      promotion.application.id,
      (workspace) => workspace.audit,
    );
    expect(
      canonicalJson(
        audit.flatMap((item) =>
          item.tester_routing ? [item.tester_routing] : [],
        ),
      ),
    ).not.toContain(admin.actor_id);
    await system.control.workspace(
      admin,
      sandbox.id,
      (workspace) => {
        workspace.app.status = "archived";
      },
      true,
      true,
    );
    expect(
      await system.control.testerRouting.settings(
        admin,
        promotion.application.id,
      ),
    ).toMatchObject({
      available: true,
      versions: [],
    });
    expect(
      (
        await configure({
          ...change,
          revision: 5,
          enabled: false,
          add_user_ids: [],
        })
      ).statusCode,
    ).toBe(200);
  });
  it("persists scoped external approval with CAS and immutable audit, without modifying historical evidence or granting technical access", async () => {
    const history = (
      await fixture.pool.query(
        "SELECT profile,status,revision,review_due_at FROM customer_onboarding WHERE customer_id='default'",
      )
    ).rows;
    const documents = (
      await fixture.pool.query(
        "SELECT * FROM customer_documents WHERE customer_id='default' ORDER BY id",
      )
    ).rows;
    expect((await workspaceApproval({ revision: 1 }, "admin")).statusCode).toBe(
      403,
    );
    expect(
      (await workspaceApproval({ revision: 1 }, "outsider")).statusCode,
    ).toBe(403);
    expect(
      (
        await workspaceApproval({
          revision: 1,
          reference: "https://user:secret@example.test/",
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (await workspaceApproval({ revision: 1, expires_at: now - 1 }))
        .statusCode,
    ).toBe(422);
    const changes = { revision: 1, reference: "external-reviewed-case-002" };
    const concurrent = await Promise.all([
      workspaceApproval(changes),
      workspaceApproval(changes),
    ]);
    expect(concurrent.map((item) => item.statusCode).sort()).toEqual([
      200, 409,
    ]);
    const status = concurrent
      .find((item) => item.statusCode === 200)!
      .json<ProductionStatus>();
    expect(status).toMatchObject({
      approval_mode: "external",
      workspace_approval_current: true,
      production_allowed: false,
      state: "inactive",
      revision: 0,
      grants: [],
      workspace_approval: { revision: 2, reference: changes.reference },
    });
    const operator = await system.control.options.identity.verify(
      tokens.operator,
    );
    expect(status.workspace_approval!.approved_by).toBe(operator.actor_id);
    expect(status.workspace_approval!.approved_at).toBeGreaterThanOrEqual(now);
    expect(
      status.workspace_approval_events?.some(
        (event) =>
          event.approval.revision === 2 && event.actor === operator.actor_id,
      ),
    ).toBe(true);
    expect(
      (
        await fixture.pool.query(
          "SELECT profile,status,revision,review_due_at FROM customer_onboarding WHERE customer_id='default'",
        )
      ).rows,
    ).toEqual(history);
    expect(
      (
        await fixture.pool.query(
          "SELECT * FROM customer_documents WHERE customer_id='default' ORDER BY id",
        )
      ).rows,
    ).toEqual(documents);
    const replacement = createProductionPlatform(fixture.pool, config);
    try {
      const restoredActor = await replacement.control.options.identity.verify(
        tokens.operator,
      );
      const restored = await replacement.production.status(
        restoredActor,
        "default",
      );
      expect(restored.workspace_approval).toEqual(status.workspace_approval);
      expect(restored.grants).toEqual([]);
    } finally {
      await replacement.app.close();
    }
  });
  it("fails closed for missing or expired external approval even with legacy approved evidence", async () => {
    await fixture.pool.query(
      "DELETE FROM servinexa_production_activations WHERE customer_id='default'",
    );
    expect((await request("/platform/production")).json()).toMatchObject({
      workspace_approval: null,
      workspace_approval_current: false,
      blockers: ["WORKSPACE_APPROVAL_REQUIRED"],
    });
    expect((await activate()).statusCode).toBe(409);
    expect((await workspaceApproval()).statusCode).toBe(200);
    await fixture.pool.query(
      "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,expires_at}','1')::text WHERE customer_id='default'",
    );
    expect((await activate()).statusCode).toBe(409);
  });
  it("preserves legacy technical records without treating their old verification as external approval", async () => {
    const legacy = {
      revision: 4,
      state: "active",
      onboarding_revision: 7,
      verification_digest: "original-legacy-verification-digest",
      evidence_ref: "original-legacy-evidence-ref",
      expires_at: now + 600,
      grants: [
        {
          binding_id: binding.id,
          version_id: versionId,
          fingerprint: "legacy-fingerprint",
        },
      ],
    };
    const bytes = JSON.stringify(legacy);
    await fixture.pool.query(
      "UPDATE servinexa_production_activations SET document=$1 WHERE customer_id='default'",
      [bytes],
    );
    expect((await request("/platform/production")).json()).toMatchObject({
      workspace_approval: null,
      production_allowed: false,
      revision: 4,
    });
    expect(
      (
        await fixture.pool.query(
          "SELECT document FROM servinexa_production_activations WHERE customer_id='default'",
        )
      ).rows[0].document,
    ).toBe(bytes);
    expect((await workspaceApproval()).statusCode).toBe(200);
    const stored = JSON.parse(
      (
        await fixture.pool.query(
          "SELECT document FROM servinexa_production_activations WHERE customer_id='default'",
        )
      ).rows[0].document,
    );
    const { workspace_approval: approved, ...original } = stored;
    expect(original).toEqual(legacy);
    expect(approved.reference).toBe("synthetic-external-workspace-001");
    expect(
      (await request("/platform/production")).json().production_allowed,
    ).toBe(false);
    expect((await activate({ revision: 4 })).json()).toMatchObject({
      production_allowed: true,
      revision: 5,
    });
  });
  it("allows document-free sandbox testing but requires current workspace and separate publication approval", async () => {
    const { enhanced, approve } = await websiteSystem();
    const call = (path: string, payload?: object) =>
      enhanced.app.inject({
        method: payload ? "POST" : "GET",
        url: "/control/api" + path,
        headers: { authorization: "Bearer " + tokens.admin },
        ...(payload ? { payload } : {}),
      });
    try {
      expect((await approve()).statusCode).toBe(200);
      expect(
        (await workspaceApproval({ revision: 1, state: "revoked" })).statusCode,
      ).toBe(200);
      const created = await call("/studio/apps", {
        name: "Unverified sandbox customer",
        description: "",
      });
      expect(created.statusCode).toBe(201);
      const sandbox = created.json<StudioApplication>();
      expect(sandbox.environment).toBe("sandbox");
      const actor = await enhanced.control.options.identity.verify(
        tokens.admin,
      );
      const source = await enhanced.control.workspace(
        actor,
        appId,
        (workspace) =>
          workspace.versions.find((item) => item.id === versionId)!,
      );
      const document = {
        definition: source.definition,
        capabilities: source.capabilities,
        canvas: source.canvas,
      };
      const saved = await call(`/studio/apps/${sandbox.id}/drafts`, {
        ...document,
        title: "No-document test",
        base_version: 0,
      });
      expect(saved.statusCode).toBe(201);
      const draft = saved.json<StudioDraft>();
      const publication = await call(
        `/studio/apps/${sandbox.id}/drafts/${draft.id}/publish`,
        { revision: draft.revision },
      );
      expect(publication.statusCode).toBe(200);
      const version = publication.json<StudioVersion>();
      const preview = await call(
        `/studio/apps/${sandbox.id}/simulations`,
        document,
      );
      expect(preview.statusCode).toBe(201);
      expect(preview.json().mode).toBe("mock");
      expect(
        (
          await call(`/connect/apps/${sandbox.id}/channel-bindings`, {
            channel: "web_chat",
            version_id: version.id,
            name: "Forbidden production binding",
          })
        ).json(),
      ).toEqual({ error: "ENVIRONMENT_MISMATCH" });
      const promotion = {
        version_id: version.id,
        reason: "Synthetic approved launch review",
      };
      expect(
        (await call(`/studio/apps/${sandbox.id}/promotions`, promotion)).json(),
      ).toEqual({ error: "PRODUCTION_VERIFICATION_REQUIRED" });
      expect(
        (
          await call("/studio/apps", {
            name: "Forbidden direct production",
            description: "",
            environment: "production",
          })
        ).json(),
      ).toEqual({ error: "PRODUCTION_VERIFICATION_REQUIRED" });
      expect((await workspaceApproval({ revision: 2 })).statusCode).toBe(200);
      const verification = (
        await fixture.pool.query(
          "SELECT revision,status,review_due_at FROM customer_onboarding WHERE customer_id='default'",
        )
      ).rows[0];
      const promoted = await call(
        `/studio/apps/${sandbox.id}/promotions`,
        promotion,
      );
      expect(promoted.statusCode).toBe(200);
      const target = promoted.json<ApplicationPromotion>();
      expect(target.application).toMatchObject({
        environment: "production",
        version: 0,
        source_application_id: sandbox.id,
      });
      expect(target.draft).toMatchObject({
        status: "draft",
        promoted_from: { version_id: version.id },
      });
      expect(
        (
          await call("/studio/apps", {
            name: "Another app under the same verified workspace",
            description: "",
            environment: "production",
          })
        ).statusCode,
      ).toBe(201);
      expect(
        (
          await fixture.pool.query(
            "SELECT revision,status,review_due_at FROM customer_onboarding WHERE customer_id='default'",
          )
        ).rows[0],
      ).toEqual(verification);
      const productionPublished = await call(
        `/studio/apps/${target.application.id}/drafts/${target.draft.id}/publish`,
        { revision: target.draft.revision },
      );
      expect(productionPublished.statusCode).toBe(200);
      const bound = await call(
        `/connect/apps/${target.application.id}/channel-bindings`,
        {
          channel: "web_chat",
          version_id: productionPublished.json<StudioVersion>().id,
          name: "Separately approved production",
        },
      );
      expect(bound.statusCode).toBe(200);
      expect(
        (
          await call("/channels/web-chat/conversations", {
            binding_id: bound.json<ChannelBinding>().id,
            client_id: "not-approved",
            locale: "en",
          })
        ).json(),
      ).toEqual({ error: "PRODUCTION_NOT_ALLOWED" });
      expect(
        (await call("/platform/production")).json<ProductionStatus>()
          .production_allowed,
      ).toBe(false);
      await fixture.pool.query(
        "UPDATE customer_documents SET expires_at=$1 WHERE customer_id='default'",
        [now - 1],
      );
      expect(
        (
          await call("/studio/apps", {
            name: "Production with expired historical documents",
            description: "",
            environment: "production",
          })
        ).statusCode,
      ).toBe(201);
      expect(
        (await call(`/studio/apps/${sandbox.id}/simulations`, document)).json()
          .mode,
      ).toBe("mock");
    } finally {
      await enhanced.app.close();
    }
  });
  it("does not accept legacy metadata-only verification as external workspace approval", async () => {
    const outsider = await system.control.options.identity.verify(
      tokens.outsider,
    );
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int count FROM customer_documents WHERE customer_id='other'",
        )
      ).rows[0].count,
    ).toBe(0);
    const noDocuments = await system.control.createApplication(
      outsider,
      "First no-document sandbox",
      "",
    );
    const source = await fixture.control.workspace(
      seedActor,
      appId,
      (workspace) => workspace.versions.find((item) => item.id === versionId)!,
    );
    const document = {
      definition: source.definition,
      capabilities: source.capabilities,
      canvas: source.canvas,
    };
    const firstDraft = await system.control.saveDraft(
      outsider,
      noDocuments.id,
      { ...document, title: "First test", base_version: 0 },
    );
    expect(
      (
        await system.control.publish(
          outsider,
          noDocuments.id,
          firstDraft.id,
          firstDraft.revision,
        )
      ).version,
    ).toBe(1);
    expect(
      (await system.control.simulate(outsider, noDocuments.id, document)).mode,
    ).toBe("mock");
    const actor = await system.control.options.identity.verify(tokens.admin);
    const sandbox = await system.control.createApplication(
      actor,
      "Metadata-only production denial",
      "",
    );
    expect(
      (await workspaceApproval({ revision: 1, state: "revoked" })).statusCode,
    ).toBe(200);
    const result = await system.app.inject({
      method: "POST",
      url: `/control/api/studio/apps/${sandbox.id}/promotions`,
      headers: { authorization: "Bearer " + tokens.admin },
      payload: {
        version_id: versionId,
        reason: "Metadata cannot authorize production",
      },
    });
    expect(result.statusCode).toBe(403);
    expect(result.json()).toEqual({
      error: "PRODUCTION_VERIFICATION_REQUIRED",
    });
  });
  it("isolates app availability from other production grants and cannot resume suspended production", async () => {
    const actor = await system.control.options.identity.verify(tokens.admin);
    const document = await fixture.control.workspace(
      actor,
      appId,
      (workspace) =>
        workspace.versions.find((version) => version.id === versionId)!,
    );
    const other = await fixture.control.createApplication(
      seedActor,
      "Independent production app",
      "",
      "production",
    );
    const draft = await fixture.control.saveDraft(actor, other.id, {
      definition: document.definition,
      capabilities: document.capabilities,
      canvas: document.canvas,
      title: "Independent version",
      base_version: 0,
    });
    const version = await fixture.control.publish(
      actor,
      other.id,
      draft.id,
      draft.revision,
    );
    const otherBinding = (
      await request(`/connect/apps/${other.id}/channel-bindings`, "admin", {
        channel: "web_chat",
        version_id: version.id,
        name: "Independent production binding",
      })
    ).json<ChannelBinding>();
    const approved = await activate({
      grants: [
        { binding_id: binding.id, version_id: versionId },
        { binding_id: otherBinding.id, version_id: version.id },
      ],
    });
    expect(approved.statusCode).toBe(200);
    const before = approved.json<ProductionStatus>();
    const existing = (
      await start("availability-existing")
    ).json<ChannelConversation>();
    const change = (state: string, revision: number, version_id?: string) =>
      system.app.inject({
        method: "PUT",
        url: `/control/api/studio/apps/${appId}/availability`,
        headers: { authorization: "Bearer " + tokens.admin },
        payload: {
          state,
          revision,
          reason: "Synthetic availability review",
          ...(version_id ? { version_id } : {}),
        },
      });
    const otherStart = () =>
      request("/channels/web-chat/conversations", "admin", {
        binding_id: otherBinding.id,
        client_id: "unaffected-production",
        locale: "en",
      });
    try {
      expect((await change("paused", 0)).statusCode).toBe(200);
      expect((await start("availability-new")).json()).toEqual({
        error: "APP_PAUSED",
      });
      expect(
        (await request(`/channels/web-chat/conversations/${existing.id}`))
          .statusCode,
      ).toBe(200);
      expect((await otherStart()).statusCode).toBe(200);
      const paused = (
        await request("/platform/production")
      ).json<ProductionStatus>();
      expect(paused.production_allowed).toBe(true);
      expect(paused.grants).toEqual(before.grants);
      expect(paused.revision).toBe(before.revision);
      expect((await change("active", 1)).statusCode).toBe(200);
      expect((await change("unpublished", 0, versionId)).statusCode).toBe(200);
      expect((await start("availability-existing")).json()).toEqual({
        error: "APP_UNPUBLISHED",
      });
      expect(
        (
          await request(`/channels/web-chat/conversations/${existing.id}`)
        ).json(),
      ).toEqual({ error: "APP_UNPUBLISHED" });
      expect((await otherStart()).statusCode).toBe(200);
      expect(
        (
          await request("/platform/tenants/default/production", "operator", {
            state: "suspended",
            revision: before.revision,
            reason: "Synthetic suspension",
          })
        ).statusCode,
      ).toBe(200);
      expect((await change("active", 1, versionId)).statusCode).toBe(200);
      expect((await start("availability-restored")).json()).toEqual({
        error: "PRODUCTION_NOT_ALLOWED",
      });
    } finally {
      const app = await fixture.control.lifecycle.get(actor, appId);
      if (app.availability.state !== "active")
        await fixture.control.lifecycle.change(actor, appId, {
          state: "active",
          revision: app.availability.revision,
          reason: "Restore fixture availability",
        });
      const scoped = await fixture.control.lifecycle.get(
        actor,
        appId,
        versionId,
      );
      if (scoped.availability.state !== "active")
        await fixture.control.lifecycle.change(actor, appId, {
          state: "active",
          revision: scoped.availability.revision,
          version_id: versionId,
          reason: "Restore fixture availability",
        });
    }
  });
  it("pauses anonymous admission without invalidating existing tokens and blocks withdrawn retries", async () => {
    const { enhanced, approve, call } = await websiteSystem();
    const actor = await system.control.options.identity.verify(tokens.admin);
    const change = async (state: "active" | "paused" | "unpublished") => {
      const current = await fixture.control.lifecycle.get(actor, appId);
      return fixture.control.lifecycle.change(actor, appId, {
        state,
        revision: current.availability.revision,
        reason: "Synthetic website availability review",
      });
    };
    try {
      expect((await approve()).statusCode).toBe(200);
      const payload = { client_nonce: "e".repeat(64), locale: "en" };
      const opened = await call("", payload);
      expect(opened.statusCode).toBe(200);
      const { token, view } = opened.json<{
        token: string;
        view: ChannelConversation;
      }>();
      const message = {
        message_id: "a".repeat(32),
        sequence: 1,
        input: { type: "selection", choice_id: "1" },
      };
      await change("paused");
      expect(
        (await call("", { ...payload, client_nonce: "f".repeat(64) })).json(),
      ).toEqual({ error: "APP_PAUSED" });
      const continued = await call(`/${view.id}/messages`, message, token);
      expect(continued.statusCode).toBe(200);
      await change("unpublished");
      expect(
        (await call(`/${view.id}/messages`, message, token)).json(),
      ).toEqual({ error: "APP_UNPUBLISHED" });
      await change("active");
      expect(
        (await call(`/${view.id}/messages`, message, token)).json(),
      ).toEqual(continued.json());
    } finally {
      const current = await fixture.control.lifecycle.get(actor, appId);
      if (current.availability.state !== "active") await change("active");
      await enhanced.app.close();
    }
  });
  it("allows an authenticated author's mock phone preview before verification without granting production execution", async () => {
    await fixture.pool.query(
      "UPDATE customer_onboarding SET status='draft',review_due_at=NULL WHERE customer_id='default'",
    );
    const workspace = await system.control.options.repository.workspace(
      "default",
      appId,
      (record) => {
        const version = record.versions.find((item) => item.id === versionId)!;
        return {
          definition: version.definition,
          capabilities: version.capabilities,
          canvas: version.canvas,
        };
      },
    );
    const path = `/studio/apps/${appId}/simulations`;
    const opened = await request(path, "admin", workspace);
    expect(opened.statusCode, opened.body).toBe(201);
    const simulation = opened.json();
    expect(simulation.mode).toBe("mock");
    expect(JSON.parse(simulation.view).outcome.interaction.message).toBe(
      "Choose an option.",
    );
    expect((await request("/platform/production")).json()).toMatchObject({
      production_allowed: false,
    });
    expect((await start("preview-is-not-production")).statusCode).toBe(403);
    expect((await request(path, "colleague", workspace)).statusCode).toBe(403);
    expect(
      (await request(`${path}/${simulation.id}`, "outsider")).statusCode,
    ).toBe(404);
    const advance = (current: typeof simulation, event: object) =>
      request(`${path}/${simulation.id}/input`, "admin", {
        revision: JSON.parse(current.view).revision,
        turn_id: randomBytes(16).toString("hex"),
        event: canonicalJson(event),
      });
    const selected = await advance(simulation, {
      type: "selection",
      choice_id: "1",
    });
    expect(selected.statusCode, selected.body).toBe(200);
    const finished = await advance(selected.json(), {
      type: "value",
      value: "Synthetic preview request",
    });
    expect(finished.statusCode, finished.body).toBe(200);
    expect(JSON.parse(finished.json().view).outcome.interaction).toMatchObject({
      type: "end",
      message: "Synthetic request recorded.",
    });
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE id=$1",
      ["1".repeat(32)],
    );
    expect((await request(`${path}/${simulation.id}`)).statusCode).toBe(403);
  });
  it("executes explicitly configured author mocks without contacting providers or promoting a production binding", async () => {
    const template = fixture.templates[0]!;
    const capabilities = JSON.parse(template.capabilities);
    for (const capability of capabilities) {
      const configured = await request(
        `/connect/apps/${appId}/integrations`,
        "admin",
        {
          name: "Synthetic author-only mock",
          mode: "mock",
          capability: canonicalJson(capability),
          response:
            template.responses[
              capability.id + ":" + capability.contract_version
            ],
          configuration: "{}",
        },
      );
      expect(configured.statusCode, configured.body).toBe(201);
    }
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(
        new Error("A phone preview must never contact a provider"),
      );
    try {
      const path = `/studio/apps/${appId}/simulations`;
      const opened = await request(path, "admin", {
        definition: template.definition,
        capabilities: template.capabilities,
        canvas: template.canvas,
      });
      expect(opened.statusCode, opened.body).toBe(201);
      const simulation = opened.json();
      const selected = await request(
        `${path}/${simulation.id}/input`,
        "admin",
        {
          revision: JSON.parse(simulation.view).revision,
          turn_id: randomBytes(16).toString("hex"),
          event: canonicalJson({ type: "value", value: "synthetic-client" }),
        },
      );
      expect(selected.statusCode, selected.body).toBe(200);
      const executed = await request(
        `${path}/${simulation.id}/execute`,
        "admin",
        {},
      );
      expect(executed.statusCode, executed.body).toBe(200);
      expect(executed.json().mode).toBe("mock");
      expect(JSON.parse(executed.json().view)).toMatchObject({
        conversation_id: "preview." + simulation.id,
        outcome: {
          interaction: { type: "end", data: { status: "available" } },
        },
      });
      expect(network).not.toHaveBeenCalled();
      expect((await start("author-mocks-are-not-production")).statusCode).toBe(
        403,
      );
    } finally {
      network.mockRestore();
    }
  });
  it("serves real anonymous published turns with exact-origin proofs, isolated retries, restart recovery and immediate suspension", async () => {
    const { enhanced, auth, settings, website, approve, call } =
      await websiteSystem();
    try {
      const start = { client_nonce: "a".repeat(64), locale: "en" };
      expect((await call("", start)).statusCode).toBe(403);
      const status = (
        await auth("/platform/production")
      ).json<ProductionStatus>();
      expect(
        status.candidates.find((item) => item.binding_id === website.id),
      ).toMatchObject({
        audience: "website_visitors",
        origins: settings.origins,
      });
      expect((await approve()).statusCode).toBe(200);
      const preflight = await enhanced.app.inject({
        method: "OPTIONS",
        url: `/public/web-chat/${website.id}/conversations`,
        headers: {
          origin: settings.origins[0],
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization,content-type",
        },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe(
        settings.origins[0],
      );
      expect(
        preflight.headers["access-control-allow-credentials"],
      ).toBeUndefined();
      const denied = await call(
        "",
        start,
        undefined,
        "https://company.example.test.evil.test",
      );
      expect(denied.statusCode).toBe(403);
      expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
      const opened = await call("", start);
      expect(opened.statusCode).toBe(200);
      const { token, view } = opened.json<{
        token: string;
        view: ChannelConversation;
      }>();
      expect(view).toMatchObject({
        mode: "production",
        sequence: 0,
        interaction: { type: "menu" },
      });
      expect((await call("", start)).json()).toEqual(opened.json());
      const message = {
        message_id: "b".repeat(32),
        sequence: 1,
        input: { type: "selection", choice_id: "1" },
      };
      expect((await call(`/${view.id}/messages`, message)).statusCode).toBe(
        401,
      );
      expect(
        (await call(`/${view.id}/messages`, message, tokens.admin)).statusCode,
      ).toBe(401);
      expect(
        (
          await call(
            `/${view.id}/messages`,
            message,
            token,
            settings.origins[1],
          )
        ).statusCode,
      ).toBe(401);
      const next = await call(`/${view.id}/messages`, message, token);
      expect(next.json()).toMatchObject({
        sequence: 1,
        interaction: { type: "collect" },
      });
      expect(
        (await call(`/${view.id}/messages`, message, token)).json(),
      ).toEqual(next.json());
      expect(
        (
          await call(
            `/${view.id}/messages`,
            {
              ...message,
              input: { type: "selection", choice_id: "different" },
            },
            token,
          )
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await enhanced.app.inject({
            method: "GET",
            url: "/control/api/platform/me",
            headers: { authorization: "Bearer " + token },
          })
        ).statusCode,
      ).toBe(401);
      const recovered = createProductionPlatform(fixture.pool, {
        ...config,
        documents: { retentionDays: 365 },
        websiteChat: true,
      });
      try {
        const complete = await recovered.app.inject({
          method: "POST",
          url: `/public/web-chat/${website.id}/conversations/${view.id}/messages`,
          headers: {
            origin: settings.origins[0],
            authorization: "Bearer " + token,
          },
          payload: {
            message_id: "c".repeat(32),
            sequence: 2,
            input: {
              type: "text",
              text: "Synthetic anonymous original request",
            },
          },
        });
        expect(complete.statusCode).toBe(200);
        expect(complete.json()).toMatchObject({
          sequence: 2,
          interaction: {
            type: "end",
            data: { request: "Synthetic anonymous original request" },
          },
        });
      } finally {
        await recovered.app.close();
      }
      const stored = (
        await fixture.pool.query(
          "SELECT payload FROM servinexa_website_sessions WHERE id=$1",
          [view.id],
        )
      ).rows[0].payload as Buffer;
      expect(
        stored.includes(Buffer.from("Synthetic anonymous original request")),
      ).toBe(false);
      expect(
        (
          await auth(
            "/platform/tenants/default/production",
            {
              revision: 1,
              state: "suspended",
              reason: "Synthetic anonymous suspension",
            },
            "operator",
          )
        ).statusCode,
      ).toBe(200);
      expect(
        (await call(`/${view.id}/messages`, message, token)).statusCode,
      ).toBe(403);
      expect(
        (await call("", { ...start, client_nonce: "d".repeat(64) })).statusCode,
      ).toBe(403);
    } finally {
      await enhanced.app.close();
    }
  });
  it("requires administrative origin changes and renewed exact-publication approval, with bounded session allocation", async () => {
    const { enhanced, auth, settings, website, approve, call } =
      await websiteSystem();
    try {
      expect(
        (
          await auth(
            `/connect/apps/${appId}/website-chat`,
            {
              revision: 1,
              binding_id: website.id,
              version_id: versionId,
              settings,
            },
            "colleague",
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await auth(
            `/connect/apps/${appId}/website-chat`,
            {
              revision: 1,
              binding_id: website.id,
              version_id: versionId,
              settings,
            },
            "outsider",
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await auth(`/connect/apps/${appId}/website-chat`, {
            revision: 1,
            binding_id: website.id,
            version_id: versionId,
            settings: {
              ...settings,
              origins: ["https://company.example.test/"],
            },
          })
        ).statusCode,
      ).toBe(422);
      expect((await approve()).statusCode).toBe(200);
      for (let index = 0; index < 20; index++)
        expect(
          (
            await call("", {
              client_nonce: index.toString(16).padStart(64, "0"),
              locale: "en",
            })
          ).statusCode,
        ).toBe(200);
      expect(
        (await call("", { client_nonce: "e".repeat(64), locale: "en" }))
          .statusCode,
      ).toBe(429);
      const changed = await auth(`/connect/apps/${appId}/website-chat`, {
        revision: 1,
        binding_id: website.id,
        version_id: versionId,
        settings: {
          ...settings,
          origins: ["https://new.company.example.test"],
          privacy_url: "https://new.company.example.test/privacy",
        },
      });
      expect(changed.statusCode).toBe(200);
      expect((await auth("/platform/production")).json()).toMatchObject({
        production_allowed: false,
        blockers: expect.arrayContaining(["PUBLICATION_CHANGED"]),
      });
      expect(
        (await call("", { client_nonce: "a".repeat(64), locale: "en" }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await auth(`/connect/apps/${appId}/website-chat`, {
            revision: 1,
            binding_id: website.id,
            version_id: versionId,
            settings,
          })
        ).statusCode,
      ).toBe(409);
    } finally {
      await enhanced.app.close();
    }
  });
  it("expires anonymous authority and purges the complete encrypted conversation payload", async () => {
    const { enhanced, approve, call } = await websiteSystem();
    try {
      expect((await approve()).statusCode).toBe(200);
      const { token, view } = (
        await call("", { client_nonce: "f".repeat(64), locale: "fr" })
      ).json<{ token: string; view: ChannelConversation }>();
      const time = vi
        .spyOn(Date, "now")
        .mockReturnValue((view.expires_at + 1) * 1000);
      try {
        expect(
          (
            await call(
              `/${view.id}/messages`,
              {
                message_id: "a".repeat(32),
                sequence: 1,
                input: { type: "selection", choice_id: "1" },
              },
              token,
            )
          ).statusCode,
        ).toBe(410);
        await enhanced.websiteChat!.store.purge(view.expires_at + 1);
        expect(
          (
            await fixture.pool.query(
              "SELECT count(*) FROM servinexa_website_sessions WHERE id=$1",
              [view.id],
            )
          ).rows[0].count,
        ).toBe("0");
      } finally {
        time.mockRestore();
      }
    } finally {
      await enhanced.app.close();
    }
  });
  it("preserves canonical fractional values across encrypted public-chat persistence", async () => {
    const { enhanced, auth, settings } = await websiteSystem();
    try {
      const actor = await enhanced.control.options.identity.verify(
        tokens.admin,
      );
      const definition = {
        schema_version: "1.1",
        id: "synthetic.fraction",
        name: "Synthetic fractional flow",
        default_locale: "en",
        entry: "amount",
        messages: {
          amount: "Enter a fractional amount.",
          confirm: "Continue?",
          end: "Recorded.",
        },
        variables: {
          amount: {
            type: "number",
            minimum: 0,
            maximum: 100,
            sensitivity: "internal",
            persistence: "conversation",
          },
        },
        capability_refs: {},
        nodes: {
          amount: {
            type: "collect",
            message: "amount",
            variable: "amount",
            next: "confirm",
          },
          confirm: {
            type: "menu",
            message: "confirm",
            choices: [{ id: "continue", label: "Continue", target: "end" }],
          },
          end: { type: "end", message: "end", display: ["amount"] },
        },
      };
      const app = await enhanced.control.workspace(
        actor,
        appId,
        (workspace) => workspace.app,
      );
      const draft = await enhanced.control.saveDraft(actor, appId, {
        definition: canonicalJson(definition),
        capabilities: "[]",
        canvas: { positions: {}, names: {} },
        title: "Synthetic fraction",
        base_version: app.version,
      });
      const published = await enhanced.control.publish(
        actor,
        appId,
        draft.id,
        draft.revision,
      );
      const configured = await auth(`/connect/apps/${appId}/website-chat`, {
        revision: 0,
        version_id: published.id,
        settings,
      });
      expect(configured.statusCode).toBe(200);
      const bindingId = configured.json<ChannelBinding>().id;
      expect(
        (
          await auth(
            "/platform/tenants/default/production",
            activation({
              grants: [{ binding_id: bindingId, version_id: published.id }],
            }),
            "operator",
          )
        ).statusCode,
      ).toBe(200);
      const opened = await enhanced.websiteChat!.start(
        bindingId,
        settings.origins[0]!,
        "d".repeat(64),
        "en",
      );
      const amount = await enhanced.websiteChat!.send(
        bindingId,
        settings.origins[0]!,
        opened.view.id,
        opened.token,
        "1".repeat(32),
        1,
        { type: "text", text: "1.25" },
      );
      expect(amount.interaction.type).toBe("menu");
      const complete = await enhanced.websiteChat!.send(
        bindingId,
        settings.origins[0]!,
        opened.view.id,
        opened.token,
        "2".repeat(32),
        2,
        { type: "selection", choice_id: "continue" },
      );
      expect(complete.interaction.data).toEqual({ amount: "1.25" });
    } finally {
      await enhanced.app.close();
    }
  });
  it("preserves historical private-document lifecycle without making it a Production prerequisite", async () => {
    const enhanced = createProductionPlatform(fixture.pool, {
      ...config,
      documents: { retentionDays: 365 },
    });
    const send = (
      path: string,
      method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
      payload?: object | Buffer,
      role: keyof typeof tokens = "admin",
      type = "application/json",
    ) =>
      enhanced.app.inject({
        method,
        url: "/control/api/platform" + path,
        headers: {
          authorization: "Bearer " + tokens[role],
          ...(payload === undefined ? {} : { "content-type": type }),
        },
        ...(payload ? { payload } : {}),
      });
    try {
      expect((await send("/production")).json().blockers).toEqual([]);
      await fixture.pool.query(
        "DELETE FROM customer_documents WHERE customer_id='default'",
      );
      await fixture.pool.query(
        "UPDATE customer_onboarding SET status='draft',revision=1,review_due_at=NULL WHERE customer_id='default'",
      );
      expect(
        (await send("/onboarding", "PUT", { revision: 1, profile })).json(),
      ).toMatchObject({ revision: 2, documents_configured: true });
      expect(
        (
          await send(
            "/onboarding/documents?category=business_registration&revision=2",
            "POST",
            Buffer.from("not a PDF"),
            "admin",
            "application/pdf",
          )
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await send(
            "/onboarding/documents?category=business_registration&revision=2",
            "POST",
            Buffer.from("%PDF-1.7\nsynthetic"),
            "colleague",
            "application/pdf",
          )
        ).statusCode,
      ).toBe(403);
      const bytes = Buffer.from(
        "%PDF-1.7\nsynthetic private original evidence\n%%EOF",
      );
      const first = await send(
        "/onboarding/documents?category=business_registration&revision=2",
        "POST",
        bytes,
        "admin",
        "application/pdf",
      );
      expect(first.statusCode).toBe(200);
      const documentId = first.json().documents[0].id as string;
      expect(first.json().revision).toBe(3);
      expect(
        (
          await send(
            "/onboarding/documents?category=representative_authorization&revision=2",
            "POST",
            bytes,
            "admin",
            "application/pdf",
          )
        ).statusCode,
      ).toBe(409);
      const second = await send(
        "/onboarding/documents?category=representative_authorization&revision=3",
        "POST",
        bytes,
        "admin",
        "application/pdf",
      );
      expect(second.statusCode).toBe(200);
      expect(second.json().revision).toBe(4);
      const stored = (
        await fixture.pool.query(
          "SELECT ciphertext FROM servinexa_private_documents WHERE document_id=$1",
          [documentId],
        )
      ).rows[0].ciphertext as Buffer;
      expect(stored.includes(bytes)).toBe(false);
      const downloaded = await send("/onboarding/documents/" + documentId);
      expect(downloaded.rawPayload).toEqual(bytes);
      expect(downloaded.headers["content-disposition"]).toContain(
        "attachment;",
      );
      expect(downloaded.headers["x-content-type-options"]).toBe("nosniff");
      expect(downloaded.headers["cache-control"]).toBe("no-store");
      expect(
        (
          await send(
            "/tenants/default/documents/" + documentId,
            "GET",
            undefined,
            "operator",
          )
        ).rawPayload,
      ).toEqual(bytes);
      expect(
        (
          await send(
            "/tenants/default/documents/" + documentId,
            "GET",
            undefined,
            "outsider",
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await send("/onboarding/submit", "POST", { revision: 4 })).json(),
      ).toMatchObject({ status: "submitted", revision: 5 });
      expect(
        (
          await send(
            "/onboarding/documents?category=business_registration&revision=5",
            "POST",
            bytes,
            "admin",
            "application/pdf",
          )
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await send(
            "/tenants/default/review",
            "POST",
            {
              revision: 5,
              status: "under_review",
              reason: "Synthetic evidence review started",
            },
            "operator",
          )
        ).json().revision,
      ).toBe(6);
      expect(
        (
          await send(
            "/tenants/default/review",
            "POST",
            {
              revision: 6,
              status: "approved",
              review_due_at: now + 600,
              reason: "Synthetic originals inspected",
            },
            "operator",
          )
        ).json().status,
      ).toBe("approved");
      expect((await send("/production")).json().blockers).toEqual([]);
      expect(
        (
          await send(
            "/tenants/default/production",
            "POST",
            activation({ expires_at: now + 300 }),
            "operator",
          )
        ).statusCode,
      ).toBe(200);
      expect((await send("/production")).json().production_allowed).toBe(true);
      expect(
        (
          await send(
            "/onboarding/documents/" + documentId + "?revision=7",
            "DELETE",
          )
        ).statusCode,
      ).toBe(200);
      expect((await send("/production")).json().production_allowed).toBe(true);
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::integer count FROM servinexa_private_documents WHERE document_id=$1",
            [documentId],
          )
        ).rows[0].count,
      ).toBe(0);
    } finally {
      await enhanced.app.close();
    }
  });
  it("denies retained document access after expiry and purges the encrypted payload", async () => {
    const enhanced = createProductionPlatform(fixture.pool, {
      ...config,
      documents: { retentionDays: 1 },
    });
    try {
      await fixture.pool.query(
        "DELETE FROM customer_documents WHERE customer_id='default'",
      );
      await fixture.pool.query(
        "UPDATE customer_onboarding SET status='draft',revision=1 WHERE customer_id='default'",
      );
      const uploaded = await enhanced.app.inject({
        method: "POST",
        url: "/control/api/platform/onboarding/documents?category=business_registration&revision=1",
        headers: {
          authorization: "Bearer " + tokens.admin,
          "content-type": "application/pdf",
        },
        payload: Buffer.from("%PDF-1.7\nsynthetic expired document"),
      });
      expect(uploaded.statusCode).toBe(200);
      const id = uploaded.json().documents[0].id as string;
      await fixture.pool.query(
        "UPDATE customer_documents SET retention_until=$2 WHERE id=$1",
        [id, now - 1],
      );
      expect(
        (
          await enhanced.app.inject({
            url: "/control/api/platform/onboarding/documents/" + id,
            headers: { authorization: "Bearer " + tokens.admin },
          })
        ).statusCode,
      ).toBe(410);
      await new PostgresPrivateDocuments(
        fixture.pool,
        executionKey,
        () => now,
        () => randomBytes(16).toString("hex"),
        1,
        async () => {},
      ).purge();
      expect(
        (
          await fixture.pool.query(
            "SELECT count(*)::integer count FROM servinexa_private_documents WHERE document_id=$1",
            [id],
          )
        ).rows[0].count,
      ).toBe(0);
    } finally {
      await enhanced.app.close();
    }
  });
  it("requires Google sessions, operator authority and tenant isolation", async () => {
    expect((await request("/platform/onboarding")).json()).toMatchObject({
      production_configured: true,
      production_allowed: false,
    });
    expect(
      (await system.app.inject({ url: "/control/api/platform/production" }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await system.app.inject({
          url: "/control/api/platform/production",
          headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await request(
          "/platform/tenants/default/production",
          "admin",
          activation(),
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (await request("/platform/tenants/default/production", "outsider"))
        .statusCode,
    ).toBe(403);
    expect((await start("before-activation")).json()).toEqual({
      error: "PRODUCTION_NOT_ALLOWED",
    });
  });
  it("requires external workspace approval, a bound developer and bounded attested grants, not documents", async () => {
    expect(
      (await workspaceApproval({ revision: 1, state: "revoked" })).statusCode,
    ).toBe(200);
    expect((await activate()).statusCode).toBe(409);
    expect((await workspaceApproval({ revision: 2 })).statusCode).toBe(200);
    await fixture.pool.query(
      "UPDATE customer_members SET identity=NULL WHERE id=$1",
      ["1".repeat(32)],
    );
    expect((await activate()).statusCode).toBe(409);
    await fixture.pool.query(
      "UPDATE customer_members SET identity=$1 WHERE id=$2",
      [googleIssuer + "|91001", "1".repeat(32)],
    );
    for (const change of [
      { evidence_ref: "" },
      { expires_at: now - 1 },
      { expires_at: now + 2000 },
      { grants: [] },
      { grants: [{ binding_id: mockBinding.id, version_id: versionId }] },
      { grants: [{ binding_id: binding.id, version_id: unsupportedVersion }] },
    ])
      expect((await activate(change)).statusCode).toBeGreaterThanOrEqual(400);
    await fixture.pool.query(
      "UPDATE customer_documents SET expires_at=$1 WHERE customer_id='default'",
      [now - 1],
    );
    expect((await activate()).statusCode).toBe(200);
  });
  it("runs real, durable canonical turns without mock invocations and survives application replacement", async () => {
    expect((await activate()).json<ProductionStatus>().production_allowed).toBe(
      true,
    );
    expect(
      (await request("/platform/onboarding")).json().production_allowed,
    ).toBe(true);
    let response = await start("durable-production");
    expect(response.statusCode).toBe(200);
    let conversation = response.json<ChannelConversation>();
    expect(conversation.mode).toBe("production");
    response = await request(
      `/channels/web-chat/conversations/${conversation.id}/messages`,
      "admin",
      {
        message_id: "production-choice",
        sequence: 1,
        input: { type: "selection", choice_id: "1" },
      },
    );
    expect(response.statusCode).toBe(200);
    conversation = response.json();
    const payload = {
      message_id: "production-value",
      sequence: 2,
      input: { type: "text", text: "Synthetic request" },
    };
    response = await request(
      `/channels/web-chat/conversations/${conversation.id}/messages`,
      "admin",
      payload,
    );
    expect(response.statusCode).toBe(200);
    expect(response.json().interaction.data).toEqual({
      request: "Synthetic request",
    });
    const result = response.json();
    await system.app.close();
    system = createProductionPlatform(fixture.pool, config);
    expect(
      (
        await request(`/channels/web-chat/conversations/${conversation.id}`)
      ).json().interaction,
    ).toEqual(result.interaction);
    expect(
      (
        await request(
          `/channels/web-chat/conversations/${conversation.id}/messages`,
          "admin",
          payload,
        )
      ).json(),
    ).toEqual(result);
    expect(
      (
        await request(
          `/channels/web-chat/conversations/${conversation.id}`,
          "colleague",
        )
      ).statusCode,
    ).toBe(404);
    const journal = (
      await fixture.pool.query(
        "SELECT capabilities,state FROM runtime_conversations WHERE id=$1",
        [conversation.id],
      )
    ).rows[0];
    expect(JSON.parse(journal.capabilities)).toEqual([]);
    expect(JSON.parse(journal.state).values.request).toBe("Synthetic request");
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS count FROM runtime_invocations WHERE conversation_id=$1",
          [conversation.id],
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it("does not promote mock bindings, capability workflows or other providers", async () => {
    expect((await activate()).statusCode).toBe(200);
    expect(
      (
        await request("/channels/web-chat/conversations", "admin", {
          binding_id: mockBinding.id,
          client_id: "mock-in-production",
          locale: "en",
        })
      ).statusCode,
    ).toBe(404);
    expect(
      await fixture.channels.options.store.publication(binding.id),
    ).toBeUndefined();
    expect(
      (
        await request(`/connect/apps/${appId}/channel-bindings`, "admin", {
          channel: "web_chat",
          version_id: unsupportedVersion,
          name: "Unsupported",
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await request(`/connect/apps/${appId}/channel-bindings`, "admin", {
          channel: "whatsapp",
          version_id: versionId,
          name: "Unsupported",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await system.app.inject({ url: "/webhooks/meta/whatsapp/synthetic" }))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await request(
          `/connect/apps/${appId}/whatsapp-conversations/${"0".repeat(32)}`,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request("/studio/simulations", "admin", {
          application_id: appId,
          version_id: versionId,
        })
      ).statusCode,
    ).toBeGreaterThanOrEqual(400);
  });
  it("serializes concurrent activation and persists immutable, complete audit records", async () => {
    const before = (
      await fixture.pool.query(
        "SELECT count(*)::int AS count FROM servinexa_production_events",
      )
    ).rows[0].count;
    const results = await Promise.all([activate(), activate()]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([
      200, 409,
    ]);
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS count FROM servinexa_production_events",
        )
      ).rows[0].count,
    ).toBe(before + 1);
    const event = (
      await fixture.pool.query(
        "SELECT document,reason FROM servinexa_production_events ORDER BY created_at DESC,id DESC",
      )
    ).rows.find(
      (row) =>
        JSON.parse(row.document).evidence_ref === "synthetic-case-2026-001",
    );
    expect(JSON.parse(event.document).grants[0].binding_id).toBe(binding.id);
    await expect(
      fixture.pool.query("DELETE FROM servinexa_production_events"),
    ).rejects.toThrow("immutable");
  });
  it("suspends existing conversations and cached retries before any journal access", async () => {
    await activate();
    const conversation = (
      await start("suspended-production")
    ).json<ChannelConversation>();
    const result = await request(
      "/platform/tenants/default/production",
      "operator",
      {
        revision: 1,
        state: "suspended",
        reason: "Synthetic immediate suspension",
      },
    );
    expect(result.statusCode).toBe(200);
    expect(result.json().production_allowed).toBe(false);
    expect((await start("suspended-production")).statusCode).toBe(403);
    expect(
      (await request(`/channels/web-chat/conversations/${conversation.id}`))
        .statusCode,
    ).toBe(403);
    expect((await activate({ revision: 1 })).json()).toEqual({
      error: "ACTIVATION_CONFLICT",
    });
    expect((await activate({ revision: 2 })).json().revision).toBe(3);
  });
  it("rechecks external approval expiry, reference, revision, bound membership and publication configuration", async () => {
    await activate();
    const conversation = (
      await start("revalidation-production")
    ).json<ChannelConversation>();
    for (const [mutation, restore] of [
      [
        `UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,expires_at}','1')::text WHERE customer_id='default'`,
        `UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,expires_at}','${now + 1200}')::text WHERE customer_id='default'`,
      ],
      [
        `UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,reference}','"changed-reference"')::text WHERE customer_id='default'`,
        `UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,reference}','"synthetic-external-workspace-001"')::text WHERE customer_id='default'`,
      ],
      [
        `UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,state}','"revoked"')::text WHERE customer_id='default'`,
        `UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,state}','"approved"')::text WHERE customer_id='default'`,
      ],
      [
        "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,revision}','2')::text WHERE customer_id='default'",
        "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{workspace_approval,revision}','1')::text WHERE customer_id='default'",
      ],
      [
        `UPDATE customer_members SET role='viewer' WHERE id='${"1".repeat(32)}'`,
        `UPDATE customer_members SET role='admin' WHERE id='${"1".repeat(32)}'`,
      ],
      [
        `UPDATE connect_bindings SET document=jsonb_set(document::jsonb,'{name}','"Changed"')::text WHERE id='${binding.id}'`,
        `UPDATE connect_bindings SET document=jsonb_set(document::jsonb,'{name}','"Synthetic production Web Chat"')::text WHERE id='${binding.id}'`,
      ],
      [
        `UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{status}','"archived"')::text WHERE id='${appId}'`,
        `UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{status}','"active"')::text WHERE id='${appId}'`,
      ],
    ]) {
      await fixture.pool.query(mutation!);
      try {
        expect(
          (await request(`/channels/web-chat/conversations/${conversation.id}`))
            .statusCode,
        ).toBe(403);
        expect(
          (await request("/platform/production")).json().production_allowed,
        ).toBe(false);
      } finally {
        await fixture.pool.query(restore!);
      }
    }
    await fixture.pool.query(
      "UPDATE servinexa_production_activations SET document=jsonb_set(document::jsonb,'{expires_at}','1')::text WHERE customer_id='default'",
    );
    expect(
      (await request(`/channels/web-chat/conversations/${conversation.id}`))
        .statusCode,
    ).toBe(403);
  });
  it.each(["suspension", "workspace revocation"] as const)(
    "orders %s behind an authorized turn and denies subsequent work",
    async (fence) => {
      await activate();
      const publication = (await new PostgresChannelStore(
        fixture.pool,
        "production",
      ).publication(binding.id))!;
      const actor = await system.control.options.identity.verify(tokens.admin);
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const order: string[] = [];
      const turn = system.production.execute(publication, actor, async () => {
        enter();
        await held;
        order.push("turn");
      });
      await entered;
      const suspension = request(
        fence === "suspension"
          ? "/platform/tenants/default/production"
          : "/platform/tenants/default/workspace-approval",
        "operator",
        {
          revision: 1,
          state: fence === "suspension" ? "suspended" : "revoked",
          reason: "Synthetic concurrent suspension",
        },
      ).then((result) => {
        order.push("suspension");
        return result;
      });
      try {
        await vi.waitFor(async () => {
          const locks = await fixture.pool.query(
            "SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",
            ["servinexa_phase2_" + process.pid],
          );
          expect(locks.rows[0].count).toBeGreaterThan(0);
        });
      } finally {
        release();
      }
      await turn;
      expect((await suspension).statusCode).toBe(200);
      expect(order).toEqual(["turn", "suspension"]);
      const denied = vi.fn(async () => undefined);
      await expect(
        system.production.execute(publication, actor, denied),
      ).rejects.toThrow("PRODUCTION_NOT_ALLOWED");
      expect(denied).not.toHaveBeenCalled();
    },
  );
  it("composes workspace offers, customer acceptance and metered website admission without granting technical approval", async () => {
    expect((await request("/commercial/config")).json()).toEqual({
      configured: false,
      collection_enabled: false,
    });
    const { enhanced, auth, approve, call } = await websiteSystem(true);
    try {
      expect((await auth("/commercial/config")).json()).toEqual({
        configured: true,
        collection_enabled: false,
      });
      const root = "/commercial/tenants/default";
      const terms = commercialTerms;
      expect((await auth(root + "/profile", terms)).statusCode).toBe(403);
      expect(
        (await auth(root + "/profile", terms, "operator")).statusCode,
      ).toBe(200);
      const offer = {
        id: "owned-commercial-offer",
        revision: 1,
        profile_revision: 1,
        plan: {
          id: "owned-commercial-plan",
          version: "1",
          currency: "CDF",
          minor_unit_exponent: 2,
          subscription_minor: "20",
          included_usage_quantity: "1",
          usage_unit_minor: "1",
          usage_metric: "conversation",
          overage_enabled: false,
          overage_spend_cap_minor: "0",
          subscription_owner: "customer",
          usage_owner: "customer",
          terms: "Synthetic agreement only; not a product price",
          tax_terms: terms.tax_treatment,
        },
      };
      const offered = await auth(root + "/offers", offer, "operator");
      expect(offered.statusCode, offered.body).toBe(200);
      expect(offered.json()).toMatchObject({
        eligibility_approval: {
          policy_version:
            '["synthetic-owned-production-market-profile","synthetic-owned-production-commercial-v1"]',
          qualification_ref: "synthetic-owned-production-qualification",
        },
      });
      const activation = {
        id: "owned-commercial-activation",
        revision: 3,
        offer_id: offer.id,
        state: "active",
        starts_at: now - 60,
        ends_at: now + 600,
        reason: "Synthetic finance approval",
      };
      expect(
        (
          await auth(
            root + "/activations",
            { ...activation, revision: 2 },
            "operator",
          )
        ).json(),
      ).toEqual({ error: "COMMERCIAL_ACCEPTANCE_REQUIRED" });
      expect(
        (
          await auth(
            root + "/acceptances",
            { revision: 2, offer_id: offer.id },
            "operator",
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await auth(
            root + "/acceptances",
            { revision: 2, offer_id: offer.id },
            "outsider",
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await auth(root + "/acceptances", { revision: 2, offer_id: offer.id }))
          .statusCode,
      ).toBe(200);
      const activated = await auth(
        root + "/activations",
        activation,
        "operator",
      );
      expect(activated.statusCode, activated.body).toBe(200);
      expect(activated.json()).toMatchObject({
        phase: "completed",
        state: "active",
      });
      expect(
        (await auth(root + "/activations", activation, "operator")).json(),
      ).toEqual(activated.json());
      const opening = { client_nonce: "c".repeat(64), locale: "en" };
      expect((await call("", opening)).statusCode).toBe(403);
      expect((await approve()).statusCode).toBe(200);
      const opened = await call("", opening);
      expect(opened.statusCode, opened.body).toBe(200);
      const { token, view } = opened.json<{
        token: string;
        view: ChannelConversation;
      }>();
      expect((await call("", opening)).json()).toEqual(opened.json());
      expect(
        (await call("", { ...opening, client_nonce: "d".repeat(64) })).json(),
      ).toEqual({ error: "BILLING_ALLOWANCE_EXHAUSTED" });
      expect(
        (
          await call(
            `/${view.id}/messages`,
            {
              message_id: "b".repeat(32),
              sequence: 1,
              input: { type: "selection", choice_id: "1" },
            },
            token,
          )
        ).statusCode,
      ).toBe(200);
      const sandbox = (
        await auth("/studio/apps", {
          name: "Synthetic meter-excluded preview",
          description: "",
          environment: "sandbox",
        })
      ).json<StudioApplication>();
      const version = JSON.parse(
        (
          await fixture.pool.query(
            "SELECT document FROM studio_versions WHERE id=$1",
            [versionId],
          )
        ).rows[0].document,
      ) as StudioVersion;
      expect(
        (
          await auth(`/studio/apps/${sandbox.id}/simulations`, {
            definition: version.definition,
            capabilities: version.capabilities,
            canvas: version.canvas,
          })
        ).statusCode,
      ).toBe(201);
      expect((await auth("/billing/tenants/default")).json()).toMatchObject({
        metering_enabled: true,
        production_allowed: false,
        allowance: {
          quantity: "1",
          managed_quantity: "1",
          included_remaining: "0",
        },
      });
      expect(
        (
          await fixture.pool.query(
            "SELECT kind,count(*)::int AS count FROM servinexa_billing_records WHERE customer_id='default' AND kind IN ('entitlement','period','usage') GROUP BY kind ORDER BY kind",
          )
        ).rows,
      ).toEqual([
        { kind: "entitlement", count: 1 },
        { kind: "period", count: 1 },
        { kind: "usage", count: 1 },
      ]);
    } finally {
      await enhanced.app.close();
    }
  });
  it("rejects synthetic sandbox authority, capability execution and expired internal principals", async () => {
    const actor = {
      actor_id: "synthetic.operator",
      tenant_id: null,
      role: "operator" as const,
      development: true,
      production_allowed: false,
    };
    await expect(
      system.production.change(
        actor,
        "default",
        activation() as Parameters<typeof system.production.change>[2],
      ),
    ).rejects.toThrow("FORBIDDEN");
    const publication = (await new PostgresChannelStore(
      fixture.pool,
      "production",
    ).publication(binding.id))!;
    const runtime = new ProductionRuntime(
      new PostgresInvocationJournal(fixture.pool),
      executionKey,
      () => now,
    );
    const principal = {
      actor_id: "synthetic.owner",
      tenant_id: "default",
      role: "editor" as const,
      development: false,
      production_allowed: true,
      session_expires_at: now + 60,
    };
    const execution = {
      ...publication.version,
      id: "synthetic-denied-execution",
      actor_id: principal.actor_id,
      responses: {},
    };
    await expect(
      runtime.run({ ...principal, development: true }, execution, "create"),
    ).rejects.toThrow("PRODUCTION_EXECUTION_DENIED");
    await expect(runtime.run(principal, execution, "execute")).rejects.toThrow(
      "PRODUCTION_EXECUTION_DENIED",
    );
    await expect(
      runtime.run(
        { ...principal, session_expires_at: now - 1 },
        execution,
        "create",
      ),
    ).rejects.toThrow("AUTH_REQUIRED");
  });
  it("rechecks queued request authority after a role change or logout", async () => {
    await activate();
    const publication = (await new PostgresChannelStore(
      fixture.pool,
      "production",
    ).publication(binding.id))!;
    const actor = await system.control.options.identity.verify(tokens.admin),
      work = vi.fn(async () => undefined);
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE id=$1",
      ["1".repeat(32)],
    );
    await expect(
      system.production.execute(publication, actor, work),
    ).rejects.toThrow("AUTH_REQUIRED");
    await fixture.pool.query(
      "UPDATE customer_members SET role='admin' WHERE id=$1",
      ["1".repeat(32)],
    );
    const hash = createHash("sha256").update(tokens.admin).digest("hex");
    try {
      await new PostgresGoogleAuthStore(fixture.pool).revoke(hash, now);
      await expect(
        system.production.execute(publication, actor, work),
      ).rejects.toThrow("AUTH_REQUIRED");
    } finally {
      await fixture.pool.query(
        "UPDATE servinexa_auth_sessions SET revoked_at=NULL WHERE token_hash=$1",
        [hash],
      );
    }
    expect(work).not.toHaveBeenCalled();
  });
});

describe("production startup with retained Meta number transfers", () => {
  let cluster: OwnedRetentionCluster, pool: Pool;
  const key = randomBytes(32), deployment = "servinexa-demo-transfer-boot";
  const now = Math.floor(Date.now() / 1000), id = () => randomBytes(16).toString("hex");
  let original: MetaWebhookIngressConfiguration, prepared: MetaWebhookIngressConfiguration, replay: Buffer;
  const configuration = (enabled = true, ingress = prepared): ProductionConfig => ({
    deployment, executionKey: key, whatsappKey: key,
    database: {host: "database", port: 5432, database: "servinexa_demo", user: "servinexa_demo", password: "owned-unused-password"},
    google: {
      clientId: "owned-transfer.apps.googleusercontent.com", clientSecret: "owned-unused-google-secret",
      redirects: {customer: "https://owned.example.test/studio", operator: "https://owned.example.test/admin"},
      operatorDomains: ["honestytech.cd"], operatorSubjects: ["owned-operator"], sessionSeconds: 300,
    },
    metaWebhookIngress: ingress, ...(enabled ? {metaNumberTransfers: true} : {}),
  });
  const history = async () => {
    const snapshot: Record<string, unknown> = {};
    for (const table of ["servinexa_meta_webhook_accounts", "servinexa_meta_webhook_routes",
      "servinexa_meta_webhook_inbox", "servinexa_meta_webhook_budgets", "servinexa_meta_number_transfers",
      "servinexa_meta_workflow_queue", "servinexa_meta_workflow_outbox", "servinexa_provider_connections"])
      snapshot[table] = (await pool.query(`SELECT * FROM ${table} ORDER BY 1,2`)).rows;
    return snapshot;
  };
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    pool = new Pool({connectionString: cluster.schemaDatabaseUrl, max: 4, connectionTimeoutMillis: 3000});
    await provisionDeploymentSchema(pool, deployment, "a".repeat(64));
    await provisionProviderSchema(pool, key);
    await provisionMetaWebhookSchema(pool, key, "meta-webhook-ingress-additive-v1");
    await provisionMetaWorkflowSchema(pool, key, "meta-studio-workflow-additive-v1");
    await provisionMetaNumberTransferSchema(pool, key, "meta-number-transfer-additive-v1");
    original = metaWebhookFixture();
    const source = {...original.accounts[0]!, tenantId: "default"};
    const destination = {...source, applicationId: id(), connectionId: id()};
    original.accounts = [source];
    prepared = {...original, accounts: [destination]};
    const cipher = new ProviderCredentialCipher(key), providers: ProviderConnection[] = [];
    for (const account of [source, destination]) {
      const application: StudioApplication = {
        id: account.applicationId, tenant_id: account.tenantId, status: "active", environment: "production",
        name: "Owned startup transfer", description: "", version: 1, created_at: now,
      };
      await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)",
        [account.applicationId, account.tenantId, canonicalJson(application)]);
      const provider: ProviderConnection = {
        id: account.connectionId, application_id: account.applicationId, provider: "meta_cloud",
        environment: "production", revision: 1, name: "Owned startup provider",
        provider_reference: "owned-reviewed-provider", provider_approved: true, execution_enabled: false,
        expires_at: now + 3600, changed_at: now, changed_by: "owned-developer", credential_slots: ["access_token"],
        assets: {app_id: original.appId, waba_id: account.wabaId, phone_number_id: account.phoneNumberId, graph_version: "v27.0"},
      };
      providers.push(provider);
      await pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
        [account.tenantId, account.applicationId, account.connectionId, provider]);
      await pool.query("INSERT INTO servinexa_provider_credentials VALUES($1,$2,$3,'access_token',$4)", [
        account.tenantId, account.applicationId, account.connectionId, cipher.seal({
          tenant: account.tenantId, application: account.applicationId, connection: account.connectionId,
          environment: "production", slot: "access_token",
        }, "owned-startup-token-not-a-provider-credential"),
      ]);
    }
    const version: StudioVersion = {
      id: id(), draft_id: id(), version: 1, fingerprint: "a".repeat(64), published_by: "owned-developer",
      published_at: now, capabilities: "[]", canvas: {positions: {}, names: {}},
      definition: canonicalJson({...contextExperience, entry: "end", variables: {}, capability_refs: {},
        messages: {end: "Owned startup fixture."}, nodes: {end: {type: "end", message: "end"}}}),
    };
    const binding: ChannelBinding = {
      id: id(), name: "Owned destination", channel: "whatsapp", enabled: true, execution_mode: "production",
      account_mode: "business_owned", account_id: destination.connectionId, version_id: version.id,
    };
    await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [version.draft_id, destination.applicationId]);
    await pool.query("INSERT INTO studio_versions VALUES($1,$2,$3,1,$4)",
      [version.id, destination.applicationId, canonicalJson(version), version.draft_id]);
    await pool.query("INSERT INTO connect_bindings(id,application_id,document,tenant_id,version_id) VALUES($1,$2,$3,$4,$5)",
      [binding.id, destination.applicationId, canonicalJson(binding), destination.tenantId, version.id]);
    replay = metaWebhookBody([source], {id: "wamid.owned-production-transfer-replay"});
    await new PostgresMetaWebhookIngress(pool, original, key, () => now).receive(metaWebhookSignature(original, replay), replay);
    const manifest: MetaNumberTransferManifest = {
      schema_version: 1, purpose: "meta-number-transfer", deployment, appSlot: original.appSlot, appId: original.appId,
      source, destination, sourceProviderDigest: digest(providers[0]), destinationProviderDigest: digest(providers[1]),
      destinationBinding: {bindingId: binding.id, versionId: version.id,
        fingerprint: grantFor({tenant_id: destination.tenantId, application_id: destination.applicationId, binding, version}).fingerprint},
      approval: {reference: "owned-explicit-startup-transfer", approvedAt: now - 60, expiresAt: now + 600},
      minimumHeadroom: {events: 1, bytes: 1},
    };
    await new PostgresMetaNumberTransfers(pool, key, () => now).transfer(manifest, {
      destinationIngress: prepared, sourceIngress: original,
    });
  });
  afterAll(async () => { await pool?.end(); cluster?.close(); });
  it("rejects app.ready when retained transfer enforcement is disabled", async () => {
    const boot = createProductionPlatform(pool, configuration(false));
    try { await expect(boot.app.ready()).rejects.toMatchObject({code: "META_NUMBER_TRANSFERS_REQUIRED"}); }
    finally { await boot.app.close(); }
  });
  it("rejects app.ready when the configured static source omits the retained destination mapping", async () => {
    const boot = createProductionPlatform(pool, configuration(true, original));
    try { await expect(boot.app.ready()).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"}); }
    finally { await boot.app.close(); }
  });
  it("boots with the exact destination and ACKs a source-scope replay without copying or executing history", async () => {
    const before = await history(), boot = createProductionPlatform(pool, configuration());
    try {
      await boot.app.ready();
      const response = await boot.app.inject({
        method: "POST", url: "/api/v1/webhooks/meta/whatsapp/" + prepared.appSlot,
        headers: {"content-type": "application/json", "x-hub-signature-256": metaWebhookSignature(prepared, replay)},
        payload: replay,
      });
      expect(response.statusCode).toBe(200);
      expect(await history()).toEqual(before);
      expect((await pool.query("SELECT 1 FROM servinexa_meta_webhook_inbox WHERE connection_id=$1",
        [prepared.accounts[0]!.connectionId])).rows).toEqual([]);
    } finally { await boot.app.close(); }
  });
});

import { randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { metaWorkflow, metaWorkflowConfiguration } from "./meta-workflow.js";
import { productionConfig } from "./production.js";
import { createApp } from "../app.js";
import {
  ControlRejected,
  type ControlPlane,
} from "../application/control-plane.js";

const connection = () => ({
  market_id: "owned-CD",
  tenant_id: "owned",
  application_id: "1".repeat(32),
  binding_id: "2".repeat(32),
  version_id: "3".repeat(32),
  fingerprint: "a".repeat(64),
  approval_ref: "owned-approval",
  approved_at: 100.25,
  expires_at: 1000.5,
  provider_connection_id: "4".repeat(32),
  provider_revision: 1,
  app_id: "123456789",
  waba_id: "234567890",
  phone_number_id: "345678901",
  graph_version: "v27.0",
  graph_addresses: ["157.240.1.1"],
  locale: "fr",
  eligibility: {
    country: "CD",
    sector: "service",
    channel: "whatsapp",
    provider: "meta_cloud",
    runtime_placement: "managed_gcp",
    processing_region: "owned-region",
  },
  integrations: [],
  grants: [
    {
      capability_id: "owned.submit",
      version: "1.0",
      permission: "owned.submit",
      risks: ["R1"],
    },
  ],
  secrets: [
    { revision: "owned", reference: "owned", environment: "OWNED_SECRET" },
  ],
});
const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
function fixture() {
  const directory = resolve(".meta-workflow-config-test-" + randomUUID());
  mkdirSync(directory, { mode: 0o700 });
  const canonical = realpathSync(directory);
  directories.push(canonical);
  const file = (name: string, value: unknown) => {
    const path = resolve(canonical, name);
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
    return path;
  };
  const source = { schema_version: 1, connections: [connection()] };
  const path = file("workflow.json", source);
  const env = {
    DEPLOY_ID: "servinexa-demo-owned",
    SERVINEXA_META_WORKFLOW: "approved",
    SERVINEXA_META_WORKFLOW_APPROVED: "servinexa-demo-owned",
    SERVINEXA_META_WORKFLOW_CONFIG_FILE: path,
  };
  return { source, path, env, file };
}
describe("protected Meta workflow configuration", () => {
  it.each(["capability_digest", "publication_digest"])("rejects coerced non-string %s privacy digests", key => {
    const parse = (value: unknown) => metaWorkflowConfiguration({schema_version: 1,
      connections: [{...connection(), privacy_inputs: [{[key]: value, fields: ["entry_value"]}]}]});
    expect(parse("a".repeat(64)).connections).toHaveLength(1);
    for (const value of [["a".repeat(64)], null, 123, {value: "a".repeat(64)}])
      expect(() => parse(value)).toThrow();
  });
  it("rejects explicit privacy policies that omit retained integration input sensitivity", () => {
    const integration = {tenant_id: "owned", capability_digest: "a".repeat(64), sensitive_inputs: ["entry_value"],
      egress: {origin: "https://business.example", addresses: ["8.8.8.8"]}};
    const item = {...connection(), integrations: [integration]};
    const parse = (privacy_inputs: unknown) => metaWorkflowConfiguration({schema_version: 1,
      connections: [{...item, privacy_inputs}]});
    expect(() => parse([])).toThrow();
    expect(() => parse([{capability_digest: "b".repeat(64), fields: ["entry_value"]}])).toThrow();
    expect(() => parse([{capability_digest: "a".repeat(64), fields: ["another_value"]}])).toThrow();
    expect(parse([{capability_digest: "a".repeat(64), fields: ["entry_value"]}]).connections).toHaveLength(1);
    expect(metaWorkflowConfiguration({schema_version: 1, connections: [item]}).connections).toHaveLength(1);
  });
  it("requires a named merchant, public pins and an existing approved secret for optional checkout",()=>{
    const checkout={merchant_id:"owned-shop",origin:"https://merchant.example",addresses:["8.8.8.8"],
      path:"/commerce",checkout_origins:["https://pay.example"],secret_reference:"owned",secret_revision:"owned"};
    const parse=(value:unknown)=>metaWorkflowConfiguration({schema_version:1,connections:[{
      ...connection(),commerce:{catalog_id:"12345",accept_order_requests:true,presentations:{},checkout:value},
    }]});
    expect(parse(checkout).connections[0]!.commerce?.checkout).toEqual(checkout);
    for (const change of [{merchant_id:undefined},{secret_reference:"missing"},{addresses:["127.0.0.1"]},{origin:"http://merchant.example"}])
      expect(()=>parse({...checkout,...change})).toThrow();
  });
  it("accepts protected commerce mappings without adding credentials or changing ordinary connections", () => {
    const commerce = {catalog_id:"12345",accept_order_requests:true,manage_availability:true,presentations:{
      browse:{type:"catalog"},detail:{type:"product",retailer_id:"dress-red-M"},
    }};
    const configuration = {schema_version:1,connections:[{...connection(),commerce}]};
    expect(metaWorkflowConfiguration(configuration)).toEqual(configuration);
    for (const invalid of [{...commerce,manage_availability:"true"},{...commerce,access_token:"not-allowed"},{...commerce,catalog_id:12345},
      {...commerce,presentations:{browse:{type:"product",retailer_id:""}}}])
      expect(()=>metaWorkflowConfiguration({schema_version:1,connections:[{...connection(),commerce:invalid}]})).toThrow();
  });
  it("advertises authoring independently of active connections without exposing protected configuration or bypassing authentication", async () => {
    const control = {
      options: {
        validationKey: new Uint8Array(32).fill(1),
        identity: {
          development: false,
          verify: async (token: unknown) => {
            if (token !== "owned-developer")
              throw new ControlRejected(401, "AUTH_REQUIRED");
            return {
              actor_id: "developer",
              tenant_id: "owned",
              role: "admin",
              development: false,
              production_allowed: false,
            };
          },
        },
      },
    } as unknown as ControlPlane;
    for (const enabled of [false, true]) {
      const app = createApp(
        control,
        enabled
          ? {
              metaWorkflow: { schema_version: 1, connections: [] },
            }
          : {},
      );
      try {
        const config = await app.inject("/control/api/auth/config");
        expect(config.statusCode).toBe(200);
        expect(config.json().native_meta_whatsapp_configured).toBe(
          enabled ? true : undefined,
        );
        const denied = await app.inject("/control/api/platform/me");
        expect(denied.statusCode).toBe(401);
        const me = await app.inject({
          url: "/control/api/platform/me",
          headers: { authorization: "Bearer owned-developer" },
        });
        expect(me.statusCode).toBe(200);
        expect(me.json().native_meta_whatsapp_configured).toBe(
          enabled ? true : undefined,
        );
        expect(me.json().production_allowed).toBe(false);
        expect(me.json()).not.toHaveProperty("connections");
        expect(me.json()).not.toHaveProperty("metaWorkflow");
      } finally {
        await app.close();
      }
    }
  });
  it("supports empty authoring and fractional approval epochs without invented Twilio fields", () => {
    const source = { schema_version: 1, connections: [connection()] };
    const saved = metaWorkflowConfiguration(source);
    expect(saved).toEqual(source);
    expect(saved.connections[0]).not.toBe(source.connections[0]);
    expect(
      metaWorkflowConfiguration({ schema_version: 1, connections: [] }),
    ).toEqual({
      schema_version: 1,
      connections: [],
    });
  });
  it("requires exact publication, market, provider revision, bounded approval and unique routes", () => {
    const item = connection();
    for (const changed of [
      { eligibility: { ...item.eligibility, channel: "ussd" } },
      { eligibility: { ...item.eligibility, provider: "whatsapp_bsp" } },
      {
        eligibility: {
          ...item.eligibility,
          runtime_placement: "customer_premises",
        },
      },
      { eligibility: { ...item.eligibility, extra: true } },
      { fingerprint: "not-an-exact-publication" },
      { app_id: "123\n" },
      { provider_revision: 0 },
      { provider_revision: 1.5 },
      { expires_at: item.approved_at + 30 * 86400 + 0.1 },
      { expires_at: item.approved_at },
      { approved_at: Number.NaN },
      { account_sid: "AC" + "5".repeat(32) },
      { service_key: "*123#" },
      { access_token: "must-not-be-inline" },
      { graph_version: "latest" },
    ])
      expect(() =>
        metaWorkflowConfiguration({
          schema_version: 1,
          connections: [{ ...item, ...changed }],
        }),
      ).toThrow();
    for (const changed of [
      { binding_id: item.binding_id },
      { provider_connection_id: item.provider_connection_id },
      { phone_number_id: item.phone_number_id },
    ])
      expect(() =>
        metaWorkflowConfiguration({
          schema_version: 1,
          connections: [
            item,
            {
              ...item,
              binding_id: "6".repeat(32),
              provider_connection_id: "7".repeat(32),
              phone_number_id: "456789012",
              ...changed,
            },
          ],
        }),
      ).toThrow();
  });
  it("rejects unapproved Graph origins, private/non-IPv4 pins and duplicate pins", () => {
    for (const graph_addresses of [
      [],
      ["127.0.0.1"],
      ["10.0.0.1"],
      ["::1"],
      ["169.254.169.254"],
      ["192.0.2.1"],
      ["graph.facebook.com"],
      ["157.240.1.1", "157.240.1.1"],
    ]) {
      expect(() =>
        metaWorkflowConfiguration({
          schema_version: 1,
          connections: [{ ...connection(), graph_addresses }],
        }),
      ).toThrow();
    }
    expect(() =>
      metaWorkflowConfiguration({
        schema_version: 1,
        connections: [
          { ...connection(), graph_origin: "https://another.example" },
        ],
      }),
    ).toThrow();
  });
  it("retains scoped capability, secret mapping and integration egress restrictions", () => {
    for (const changed of [
      {
        grants: [
          {
            capability_id: "owned",
            version: "1",
            permission: "owned",
            risks: ["anything"],
          },
        ],
      },
      {
        grants: [
          {
            capability_id: "owned",
            version: "1",
            permission: "owned",
            risks: ["R1"],
            resource_field: "id",
          },
        ],
      },
      {
        secrets: [
          {
            revision: "owned",
            reference: "owned",
            environment: "invalid-name",
          },
        ],
      },
      { secrets: [connection().secrets[0], connection().secrets[0]] },
      {
        integrations: [
          {
            tenant_id: "another",
            egress: { origin: "https://example.com", addresses: ["1.1.1.1"] },
          },
        ],
      },
      {
        integrations: [
          {
            tenant_id: "owned",
            egress: {
              origin: "http://127.0.0.1",
              addresses: ["127.0.0.1"],
              local_fixture: true,
            },
          },
        ],
      },
    ])
      expect(() =>
        metaWorkflowConfiguration({
          schema_version: 1,
          connections: [{ ...connection(), ...changed }],
        }),
      ).toThrow();
  });
  it("requires deployment approval, owner-private canonical files and duplicate-free JSON", () => {
    const { env, path, source } = fixture();
    expect(metaWorkflow({})).toBeUndefined();
    expect(metaWorkflow(env)).toEqual(source);
    for (const changed of [
      { SERVINEXA_META_WORKFLOW: "enabled" },
      { SERVINEXA_META_WORKFLOW_APPROVED: "another" },
      { SERVINEXA_META_WORKFLOW_CONFIG_FILE: "relative.json" },
    ])
      expect(() => metaWorkflow({ ...env, ...changed })).toThrow();
    chmodSync(path, 0o644);
    expect(() => metaWorkflow(env)).toThrow();
    chmodSync(path, 0o600);
    symlinkSync(path, path + ".link");
    expect(() =>
      metaWorkflow({
        ...env,
        SERVINEXA_META_WORKFLOW_CONFIG_FILE: path + ".link",
      }),
    ).toThrow();
    writeFileSync(
      path,
      '{"schema_version":1,"schema_version":1,"connections":[]}',
    );
    expect(() => metaWorkflow(env)).toThrow();
  });
  it("requires durable ingress, onboarding and the exact ingress asset/scope mapping; disallows mixed native adapters", () => {
    const { env: workflowEnv, file } = fixture();
    const item = connection();
    const account = {
      tenantId: item.tenant_id,
      applicationId: item.application_id,
      connectionId: item.provider_connection_id,
      revision: item.provider_revision,
      wabaId: item.waba_id,
      phoneNumberId: item.phone_number_id,
    };
    const ingress = {
      purpose: "meta-webhook-ingress",
      appSlot: "owned",
      verifyToken: "c".repeat(64),
      appId: item.app_id,
      appSecret: "d".repeat(32),
      accounts: [account],
    };
    const env = {
      ...workflowEnv,
      SERVINEXA_MODE: "production",
      NODE_ENV: "production",
      SERVINEXA_AUTH_MODE: "google",
      POSTGRES_HOST: "database",
      POSTGRES_PORT: "5432",
      POSTGRES_DB: "servinexa_demo",
      POSTGRES_USER: "servinexa_demo",
      POSTGRES_PASSWORD: "synthetic-password-for-owned-test",
      SERVINEXA_EXECUTION_KEY: "a".repeat(64),
      SERVINEXA_WHATSAPP_KEY: "b".repeat(64),
      SERVINEXA_GOOGLE_AUTH_CONFIG: file("google.json", {
        clientId: "production-fixture.apps.googleusercontent.com",
        clientSecret: "synthetic-secret-not-a-google-credential",
        redirects: {
          customer: "https://owned.example/studio",
          operator: "https://owned.example/admin",
        },
        operatorSubjects: [],
        operatorDomains: [],
        sessionSeconds: 300,
      }),
      SERVINEXA_PROVIDER_ONBOARDING: "workspace",
      SERVINEXA_META_WEBHOOK: "durable_ingress",
      SERVINEXA_META_WEBHOOK_APPROVED: workflowEnv.DEPLOY_ID,
      SERVINEXA_META_WEBHOOK_CONFIG_FILE: file("ingress.json", ingress),
    };
    expect(productionConfig(env).metaWorkflow?.connections).toHaveLength(1);
    expect(() =>
      productionConfig({ ...env, SERVINEXA_PROVIDER_ONBOARDING: "disabled" }),
    ).toThrow("provider onboarding");
    expect(() =>
      productionConfig({
        ...env,
        SERVINEXA_META_WEBHOOK: "disabled",
        SERVINEXA_META_WEBHOOK_CONFIG_FILE: undefined,
        SERVINEXA_META_WEBHOOK_APPROVED: undefined,
      }),
    ).toThrow("durable Meta ingress");
    for (const changed of [
      { tenantId: "other" },
      { applicationId: "9".repeat(32) },
      { connectionId: "9".repeat(32) },
      { revision: 2 },
      { wabaId: "999999999" },
      { phoneNumberId: "999999999" },
    ]) {
      file("ingress.json", {
        ...ingress,
        accounts: [{ ...account, ...changed }],
      });
      expect(() => productionConfig(env)).toThrow(
        "exact durable-ingress mapping",
      );
    }
    file("ingress.json", { ...ingress, appId: "999999999" });
    expect(() => productionConfig(env)).toThrow(
      "exact durable-ingress mapping",
    );
    file("ingress.json", ingress);
    expect(() =>
      productionConfig({
        ...env,
        SERVINEXA_NATIVE_WHATSAPP: "twilio",
        SERVINEXA_NATIVE_WHATSAPP_APPROVED: env.DEPLOY_ID,
        SERVINEXA_NATIVE_WHATSAPP_CONFIG_FILE: file("twilio.json", {
          schema_version: 1,
          connections: [],
        }),
      }),
    ).toThrow("not yet qualified");
    file("workflow.json", { schema_version: 1, connections: [] });
    expect(productionConfig(env).metaWorkflow?.connections).toEqual([]);
  });
});

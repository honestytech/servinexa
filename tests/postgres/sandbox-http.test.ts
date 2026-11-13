import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ConnectIntegration,
  type ControlIdentity,
  type SandboxWorkflowResult,
  type ChannelConversation,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { SandboxHttp } from "../../apps/api/src/infrastructure/sandbox-http.js";
import {
  CanonicalChannels,
  type ChannelSession,
} from "../../apps/api/src/application/channels.js";
import { PostgresChannelStore } from "../../apps/api/src/infrastructure/channel-store.js";
import { PhoneVerification } from "../../apps/api/src/application/phone-verification.js";
import { PostgresPhoneVerificationStore } from "../../apps/api/src/infrastructure/phone-verification-store.js";
import type { ProductionService } from "../../apps/api/src/application/production.js";
import {
  PostgresSandboxHttpStore,
  sandboxHttpLimits,
} from "../../apps/api/src/infrastructure/sandbox-http-store.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { parseConnector } from "../../apps/api/src/application/connectors.js";
import { sandboxHttpConfiguration } from "../../apps/api/src/config/sandbox-http.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../../apps/api/src/infrastructure/google-identity.js";
import {
  googleIssuer,
  PostgresGoogleAuthStore,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import {
  provisionSandboxHttpSchema,
  verifySandboxHttpSchema,
} from "../../apps/api/src/bootstrap/sandbox-http-schema.js";
import { controlSystem } from "../control/support.js";
import { fixture, SECRET } from "../http/fixtures.js";
import { openApiEvidence } from "../fixtures/openapi.js";

describe("bounded genuine Sandbox HTTP dispatch", () => {
  let base: Awaited<ReturnType<typeof controlSystem>>;
  let provider: Awaited<ReturnType<typeof fixture>>;
  let portal: ReturnType<typeof createApp>;
  let control: ControlPlane;
  let actor: ControlIdentity;
  let appId: string;
  let integration: ConnectIntegration;
  let now: number;
  let google: GoogleControlIdentity;
  let sessions: PostgresGoogleAuthStore;
  let tokens: Record<"admin" | "viewer" | "outsider", string>;
  let revalidations: number;
  const encryptionKey = randomBytes(32);
  const id = () => randomUUID().replaceAll("-", "");
  const service = (limits = { ...sandboxHttpLimits }, selfService = false) =>
    new SandboxHttp({
      store: new PostgresSandboxHttpStore(
        base.pool,
        encryptionKey,
        () => now,
        async (current, client) => {
          revalidations++;
          await google.revalidate(current, {
            session: (hash, time) => sessions.session(hash, time, client),
          });
        },
        limits,
      ),
      journal: new PostgresInvocationJournal(base.pool),
      key: encryptionKey,
      clock: () => now,
      origins: selfService
        ? []
        : [
            {
              origin: provider.origin,
              addresses: ["127.0.0.1"],
              local_fixture: true,
            },
          ],
      ...(selfService
        ? { selfService: true }
        : { fixtureCertificate: provider.certificate! }),
    });
  const scope = () => ({ actor, app: appId, integration: integration.id });
  const test = (test_id = id()) => ({
    test_id,
    confirmed: true as const,
    inputs: '{"identifier":"synthetic"}',
  });
  const path = () =>
    `/control/api/connect/apps/${appId}/integrations/${integration.id}`;
  const request = (
    suffix: string,
    payload: object,
    token = tokens.admin,
    method: "POST" | "PUT" = "POST",
  ) =>
    portal.inject({
      method,
      url: path() + suffix,
      headers: { authorization: "Bearer " + token },
      payload,
    });
  async function publishedWorkflow(
    write = false,
    selection?: "original" | "missing" | "wrong-capability",
  ) {
    const cap = parseCapability(parseJson(integration.capability));
    if (write) {
      if (cap.execution.kind !== "http") throw new Error("Owned fixture");
      cap.execution.method = "POST";
      cap.policy = { effect: "write", risk: "R1", confirmation_required: true };
      integration.capability = canonicalJson(cap);
      const configuration = parseJson(integration.configuration) as Record<
        string,
        unknown
      >;
      configuration.query_parameters = {};
      configuration.body_parameters = { identifier: "identifier" };
      integration.configuration = canonicalJson(configuration);
      await control.workspace(
        actor,
        appId,
        (workspace) => {
          Object.assign(workspace.integrations[0]!, integration);
        },
        true,
      );
    }
    const secondCap = parseCapability(parseJson(canonicalJson(cap)));
    secondCap.id = "demo.second";
    delete secondCap.inputs.properties.identifier!.minLength;
    if (secondCap.execution.kind !== "http") throw new Error("Owned fixture");
    secondCap.execution.integration_revision = "sandbox_fixture_second";
    const second = {
      ...integration,
      id: id(),
      capability: canonicalJson(secondCap),
    };
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        workspace.integrations.push(second);
      },
      true,
    );
    await service().credential(
      { ...scope(), integration: second.id },
      "CONNECTOR_TEST_KEY",
      SECRET,
    );
    const bundle = parseJson(
      readFileSync("demos/status-inquiry.mock.json", "utf8"),
    ) as {
      experience: Record<string, unknown>;
    };
    const definition = {
      ...bundle.experience,
      schema_version: "1.2",
      messages: {
        identifier: "Enter a synthetic identifier.",
        lookup: "First test action.",
        second: "Second test action.",
        done: "Provider value withheld: {status}",
        failed: "Test failed.",
      },
      capability_refs: {
        lookup: { id: cap.id, version: cap.contract_version },
        second: { id: secondCap.id, version: secondCap.contract_version },
      },
      nodes: {
        identifier: {
          type: "collect",
          message: "identifier",
          variable: "identifier",
          next: "lookup",
        },
        lookup: {
          type: "action",
          message: "lookup",
          capability: "lookup",
          inputs: { identifier: "identifier" },
          outputs: { status: "status" },
          success: "route",
          failure: "failed",
          authorization: { permission: "status.read" },
          confirmation_required: write,
        },
        route: {
          type: "decision",
          cases: [
            {
              variable: "status",
              operator: "equals",
              value: "available",
              target: "second",
            },
          ],
          default: "failed",
        },
        second: {
          type: "action",
          message: "second",
          capability: "second",
          inputs: { identifier: "status" },
          outputs: {},
          success: "done",
          failure: "failed",
          authorization: { permission: "status.read" },
          confirmation_required: write,
        },
        done: { type: "end", message: "done", display: ["status"] },
        failed: { type: "end", message: "failed" },
      },
    };
    const draft = await control.saveDraft(actor, appId, {
      definition: canonicalJson(definition),
      capabilities: canonicalJson([cap, secondCap]),
      canvas: { positions: {}, names: {} },
      ...(selection
        ? {
            api_connections: {
              [`${cap.id}:${cap.contract_version}`]:
                selection === "original"
                  ? integration.id
                  : selection === "wrong-capability"
                    ? second.id
                    : id(),
            },
          }
        : {}),
      title: "Two real test actions",
      base_version: 0,
    });
    const version = await control.publish(
      actor,
      appId,
      draft.id,
      draft.revision,
    );
    return { version, second };
  }
  const action = (result: SandboxWorkflowResult) => ({
    operation: "execute" as const,
    operation_id: id(),
    confirmed: true as const,
    revision: result.view!.revision,
    invocation_id: result.view!.pending!.invocation_id,
    input_digest: result.view!.pending!.input_digest,
  });
  async function canonicalRealChat() {
    await base.pool.query(
      readFileSync(
        "apps/api/migrations/phone-verification/0001_twilio_verify.sql",
        "utf8",
      ),
    );
    const bundle = parseJson(
      readFileSync("demos/status-inquiry.mock.json", "utf8"),
    ) as { experience: unknown };
    const draft = await control.saveDraft(actor, appId, {
      definition: canonicalJson(bundle.experience),
      capabilities: canonicalJson([
        parseCapability(parseJson(integration.capability)),
      ]),
      canvas: { positions: {}, names: {} },
      title: "Real channel test",
      base_version: 0,
    });
    const version = await control.publish(
      actor,
      appId,
      draft.id,
      draft.revision,
    );
    const phoneStore = new PostgresPhoneVerificationStore(
      base.pool,
      encryptionKey,
      () => now,
      (current, client) =>
        google.revalidate(current, {
          session: (hash, time) => sessions.session(hash, time, client),
        }),
    );
    await phoneStore.configure(actor, appId, {
      revision: 0,
      enabled: true,
      account_sid: "AC" + "a".repeat(32),
      service_sid: "VA" + "b".repeat(32),
      auth_token: "c".repeat(32),
    });
    const sms = {
      start: vi.fn(
        async (_credentials: unknown, _phone: string) => "VE" + "d".repeat(32),
      ),
      check: vi.fn(
        async (
          _credentials: unknown,
          _verification: string,
          _phone: string,
          code: string,
        ) => code === "923741",
      ),
    };
    const managed = vi.fn(async () => {
      throw new Error("Managed Production must stay capability-free");
    });
    const channels = new CanonicalChannels({
      ...base.channels.options,
      control,
      clock: () => now,
      store: new PostgresChannelStore(base.pool, "production"),
      accounts: new Map(),
      isCredential: (value) => google.isCredential(value),
      phoneVerification: new PhoneVerification(phoneStore, sms, () => now),
      sandboxHttp: service().channel,
      production: {
        service: { execute: managed } as unknown as ProductionService,
        runtime: { run: managed },
      },
    });
    await portal.close();
    portal = createApp(control, { channels, sandboxHttp: service() });
    const bindingResponse = await portal.inject({
      method: "POST",
      url: `/control/api/connect/apps/${appId}/channel-bindings`,
      headers: { authorization: "Bearer " + tokens.admin },
      payload: {
        name: "Explicit real Sandbox Web Chat",
        channel: "web_chat",
        version_id: version.id,
        sandbox_http: { confirmed: true, integration_id: integration.id },
      },
    });
    expect(bindingResponse.statusCode).toBe(200);
    const binding = bindingResponse.json() as { id: string };
    const start = (consent = true) =>
      portal.inject({
        method: "POST",
        url: "/control/api/channels/web-chat/conversations",
        headers: { authorization: "Bearer " + tokens.admin },
        payload: {
          binding_id: binding.id,
          client_id: "owned-real-sandbox-chat",
          locale: "en",
          ...(consent ? { sandbox_http: { confirmed: true } } : {}),
        },
      });
    const send = (
      conversation: ChannelConversation,
      text: string | true,
      message = id(),
    ) => {
      const payload = {
        message_id: message,
        sequence: conversation.sequence + 1,
        input:
          text === true
            ? { type: "confirmation", confirmed: true }
            : { type: "text", text },
      };
      return {
        payload,
        request: () =>
          portal.inject({
            method: "POST",
            url: `/control/api/channels/web-chat/conversations/${conversation.id}/messages`,
            headers: { authorization: "Bearer " + tokens.admin },
            payload,
          }),
      };
    };
    return { start, send, sms, managed, phoneStore, binding, version };
  }
  beforeEach(async () => {
    base = await controlSystem();
    provider = await fixture(true);
    await base.pool.query(
      readFileSync("apps/api/migrations/sandbox/0002_http_tests.sql", "utf8"),
    );
    await base.pool.query(
      readFileSync("apps/api/migrations/auth/0001_google_sessions.sql", "utf8"),
    );
    now = Math.floor(Date.now() / 1000);
    revalidations = 0;
    const config = {
      clientId: "owned-fixture.apps.googleusercontent.com",
      clientSecret: "owned-fixture-google-secret",
      redirects: {
        customer: "https://owned.example.test/studio",
        operator: "https://owned.example.test/admin",
      },
      operatorSubjects: ["owned-operator"],
      operatorDomains: ["example.test"],
      sessionSeconds: 300,
    };
    sessions = new PostgresGoogleAuthStore(base.pool);
    google = new GoogleControlIdentity(
      config,
      sessions,
      new GoogleOidcProvider(config),
      () => now,
    );
    tokens = {} as typeof tokens;
    for (const role of ["admin", "viewer", "outsider"] as const) {
      const member = id(),
        subject = "owned-sandbox-" + role;
      const token = "svx_session_" + randomBytes(32).toString("base64url");
      tokens[role] = token;
      await base.pool.query(
        "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          member,
          role === "outsider" ? "other" : "default",
          role + "@owned.example.test",
          role === "viewer" ? "viewer" : "admin",
          googleIssuer + "|" + subject,
          now,
        ],
      );
      await sessions.issue({
        token_hash: createHash("sha256").update(token).digest("hex"),
        member_id: member,
        subject,
        operator_domain: null,
        created_at: now,
        expires_at: now + 300,
      });
    }
    actor = await google.verify(tokens.admin);
    control = new ControlPlane({
      ...base.control.options,
      identity: google,
    });
    appId = (await control.createApplication(actor, "HTTPS Sandbox", "")).id;
    const bundle = parseJson(
      readFileSync("demos/status-inquiry.mock.json", "utf8"),
    ) as { capabilities: unknown[] };
    const cap = parseCapability(bundle.capabilities[0]);
    if (cap.execution.kind !== "http")
      throw new Error("Owned fixture capability");
    cap.execution.integration_revision = "sandbox_fixture_v1";
    integration = {
      id: id(),
      name: "Owned HTTPS test",
      mode: "http",
      revision: 1,
      capability: canonicalJson(cap),
      response: "{}",
      approved: false,
      execution_enabled: false,
      configuration: canonicalJson({
        connector: parseConnector({
          name: "Owned HTTPS provider",
          base_url: provider.origin,
          auth_type: "bearer",
          auth_secret: "CONNECTOR_TEST_KEY",
          timeout_seconds: 1,
        }),
        egress: {
          origin: provider.origin,
          addresses: ["127.0.0.1"],
          local_fixture: true,
        },
        success_contract: "Owned provider test API returns a typed status.",
        query_parameters: { identifier: "identifier" },
        output_parameters: { status: "/result/state" },
      }),
    };
    // Fixture-only loopback registry cannot be authored through the public validator.
    await control.workspace(
      actor,
      appId,
      (workspace) => workspace.integrations.push(integration),
      true,
    );
    portal = createApp(control, { sandboxHttp: service() });
    await service().credential(scope(), "CONNECTOR_TEST_KEY", SECRET);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await portal?.close();
    await provider?.close();
    await base?.app.close();
    if (base) {
      await base.pool.query(`DROP SCHEMA "${base.schema}" CASCADE`);
      await base.pool.end();
    }
  });

  it("admits an authorized customer's public API through the actual configuration route and fences tampered or cross-app pins", async () => {
    const resolve = vi
      .spyOn(Resolver.prototype, "resolve4")
      .mockResolvedValue(["8.8.8.8"]);
    await portal.close();
    const real = service({ ...sandboxHttpLimits }, true);
    portal = createApp(control, { sandboxHttp: real });
    const config = parseJson(integration.configuration) as Record<
      string,
      unknown
    >;
    const connector = {
      ...(config.connector as object),
      base_url: "https://customer.example.test/v1",
      auth_type: "bearer",
    };
    config.connector = connector;
    config.openapi = openApiEvidence(
      parseCapability(parseJson(integration.capability)),
      connector,
    );
    config.output_parameters = { status: "/status" };
    config.success_statuses = [200];
    config.egress = {
      origin: "https://customer.example.test",
      addresses: ["127.0.0.1"],
      local_fixture: true,
    };
    const payload = {
      name: "Customer test API",
      mode: "http",
      capability: integration.capability,
      response: "{}",
      configuration: canonicalJson(config),
    };
    const save = (extra = {}, token = tokens.admin) =>
      portal.inject({
        method: "POST",
        url: `/control/api/connect/apps/${appId}/integrations`,
        headers: { authorization: "Bearer " + token },
        payload: { ...payload, ...extra },
      });
    expect((await save()).statusCode).toBe(403);
    expect((await save({ authorized: true }, tokens.viewer)).statusCode).toBe(
      403,
    );
    expect((await save({ authorized: true }, tokens.outsider)).statusCode).toBe(
      404,
    );
    expect(resolve).not.toHaveBeenCalled();
    const response = await save({ authorized: true });
    expect(response.statusCode).toBe(201);
    integration = response.json();
    const saved = parseJson(integration.configuration) as Record<
      string,
      unknown
    >;
    expect(saved.egress).toEqual({
      origin: "https://customer.example.test",
      addresses: ["8.8.8.8"],
    });
    expect(saved.sandbox_origin).toMatchObject({ actor_id: actor.actor_id });
    expect(resolve).toHaveBeenCalledOnce();
    expect(provider.requests).toHaveLength(0);
    const other = await control.createApplication(actor, "Other Sandbox", "");
    const copied = { ...integration, id: id() };
    await control.workspace(
      actor,
      other.id,
      (workspace) => {
        workspace.integrations.push(copied);
      },
      true,
    );
    await expect(
      real.test({ ...scope(), app: other.id, integration: copied.id }, test()),
    ).rejects.toMatchObject({ code: "SANDBOX_TEST_ORIGIN_DENIED" });
    (saved.egress as { addresses: string[] }).addresses = ["1.1.1.1"];
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        workspace.integrations.find(
          (item) => item.id === integration.id,
        )!.configuration = canonicalJson(saved);
      },
      true,
    );
    await expect(real.test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_TEST_ORIGIN_DENIED",
    });
    expect(provider.requests).toHaveLength(0);
  });

  it("charges self-service DNS admission against shared durable limits before resolving or dispatching", async () => {
    const resolve = vi
      .spyOn(Resolver.prototype, "resolve4")
      .mockResolvedValue(["8.8.8.8"]);
    const limits = { ...sandboxHttpLimits, tests_per_minute: 1 };
    const config = parseJson(integration.configuration) as Record<
      string,
      unknown
    >;
    config.connector = {
      ...(config.connector as object),
      base_url: "https://customer.example.test",
    };
    await service(limits, true).prepareIntegration(
      actor,
      appId,
      integration.capability,
      canonicalJson(config),
      true,
    );
    await expect(
      service(limits, true).prepareIntegration(
        actor,
        appId,
        integration.capability,
        canonicalJson(config),
        true,
      ),
    ).rejects.toMatchObject({ code: "SANDBOX_HTTP_LIMIT" });
    expect(resolve).toHaveBeenCalledOnce();
    expect(provider.requests).toHaveLength(0);
  });

  it("revokes only archived-app Sandbox credentials idempotently and retains quota, test and invocation evidence", async () => {
    const current = service();
    await expect(
      current.revokeApplicationCredentials(actor, appId),
    ).rejects.toMatchObject({
      code: "SANDBOX_OFFBOARDING_REQUIRES_ARCHIVE",
    });
    await current.test(scope(), test());
    const usage = await base.pool.query(
      "SELECT daily,minutely,stored_tests,storage_bytes FROM sandbox_http_usage",
    );
    const history = await base.pool.query(
      "SELECT test_id,status,fingerprint FROM sandbox_http_tests",
    );
    const journal = await base.pool.query(
      "SELECT id,state FROM runtime_conversations",
    );
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        workspace.app.status = "archived";
      },
      true,
    );
    expect(await current.revokeApplicationCredentials(actor, appId)).toEqual({
      deleted: 1,
    });
    expect(await current.revokeApplicationCredentials(actor, appId)).toEqual({
      deleted: 0,
    });
    expect(
      (
        await base.pool.query(
          "SELECT count(*) count FROM sandbox_http_credentials",
        )
      ).rows[0].count,
    ).toBe("0");
    expect(
      (
        await base.pool.query(
          "SELECT daily,minutely,stored_tests,storage_bytes FROM sandbox_http_usage",
        )
      ).rows,
    ).toEqual(usage.rows);
    expect(
      (
        await base.pool.query(
          "SELECT test_id,status,fingerprint FROM sandbox_http_tests",
        )
      ).rows,
    ).toEqual(history.rows);
    expect(
      (await base.pool.query("SELECT id,state FROM runtime_conversations"))
        .rows,
    ).toEqual(journal.rows);
    await expect(current.test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_ONLY",
    });
    expect(provider.requests).toHaveLength(1);
  });

  it("uses canonical authenticated Web Chat turns for consent, real customer-owned Twilio verification and one fenced HTTPS action", async () => {
    const chat = await canonicalRealChat();
    expect((await chat.start(false)).statusCode).toBe(404);
    let response = await chat.start();
    expect(response.statusCode).toBe(200);
    let conversation = response.json() as ChannelConversation;
    expect(conversation.mode).toBe("sandbox_http");
    response = await chat.send(conversation, "synthetic").request();
    expect(response.statusCode).toBe(200);
    conversation = response.json();
    expect(conversation.interaction.type).toBe("confirmation");
    expect(chat.sms.start).not.toHaveBeenCalled();
    expect(provider.requests).toHaveLength(0);
    response = await chat.send(conversation, true).request();
    expect(response.statusCode).toBe(200);
    conversation = response.json();
    expect(conversation.interaction).toMatchObject({
      type: "collect",
      input_purpose: "phone_number",
    });
    expect(chat.sms.start).not.toHaveBeenCalled();
    response = await chat.send(conversation, "+12025550124").request();
    expect(response.statusCode).toBe(200);
    conversation = response.json();
    expect(conversation.interaction).toMatchObject({
      type: "collect",
      input_purpose: "otp",
    });
    expect(response.body).not.toContain("123456");
    expect(chat.sms.start).toHaveBeenCalledTimes(1);
    expect(chat.sms.start.mock.calls[0]?.[0]).toMatchObject({
      account_sid: "AC" + "a".repeat(32),
      service_sid: "VA" + "b".repeat(32),
    });
    // The old synthetic mock code is a wrong code on the real customer gate.
    response = await chat.send(conversation, "123456").request();
    expect(response.statusCode).toBe(200);
    conversation = response.json();
    expect(conversation.invalid).toBe(true);
    expect(conversation.interaction).toMatchObject({
      type: "collect",
      input_purpose: "otp",
    });
    expect(chat.sms.check).toHaveBeenCalledTimes(1);
    expect(provider.requests).toHaveLength(0);
    const approved = chat.send(conversation, "923741");
    response = await approved.request();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      mode: "sandbox_http",
      interaction: { type: "end" },
    });
    expect(provider.requests).toHaveLength(1);
    expect(chat.sms.check).toHaveBeenCalledTimes(2);
    const replay = await approved.request();
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(response.json());
    expect(provider.requests).toHaveLength(1);
    expect(chat.sms.start).toHaveBeenCalledTimes(1);
    expect(chat.sms.check).toHaveBeenCalledTimes(2);
    expect(chat.managed).not.toHaveBeenCalled();
    const stored = await base.pool.query(
      "SELECT document FROM connect_channel_sessions WHERE id=$1",
      [conversation.id],
    );
    const session = JSON.parse(stored.rows[0].document) as ChannelSession;
    expect(session.simulation.actor_id).toBe(actor.actor_id);
    expect(session.sandbox).toMatchObject({
      execution: "http",
      actor_id: actor.actor_id,
      version_id: chat.version.id,
    });
    expect(stored.rows[0].document).not.toContain(tokens.admin);
    const journal = await base.pool.query(
      "SELECT actor_id FROM runtime_conversations WHERE id LIKE 'sandbox.channel.%'",
    );
    expect(journal.rows.map((row) => row.actor_id)).toEqual([actor.actor_id]);
    const forbidden = await portal.inject({
      url: `/control/api/channels/web-chat/conversations/${conversation.id}`,
      headers: { authorization: "Bearer " + tokens.viewer },
    });
    expect(forbidden.statusCode).toBe(404);
    const quota = await base.pool.query("SELECT daily FROM sandbox_http_usage");
    expect(quota.rows[0].daily).toBe(10);
    const receipts = await base.pool.query(
      "SELECT count(*) count FROM connect_channel_receipts WHERE session_id=$1",
      [conversation.id],
    );
    const denied = await chat.send(response.json(), "another-turn").request();
    expect(denied.statusCode).toBe(429);
    expect(
      (
        await base.pool.query(
          "SELECT count(*) count FROM connect_channel_receipts WHERE session_id=$1",
          [conversation.id],
        )
      ).rows,
    ).toEqual(receipts.rows);
    expect(provider.requests).toHaveLength(1);
  });

  it("never accepts a mock-sealed approved proof or an authenticated-phone flag as real Sandbox HTTP authority", async () => {
    const chat = await canonicalRealChat();
    let conversation = (await chat.start()).json() as ChannelConversation;
    conversation = (
      await chat.send(conversation, "synthetic").request()
    ).json();
    conversation = (await chat.send(conversation, true).request()).json();
    const row = await base.pool.query(
      "SELECT document FROM connect_channel_sessions WHERE id=$1",
      [conversation.id],
    );
    const session = JSON.parse(row.rows[0].document) as ChannelSession;
    const fingerprint = session.phone_verification!.request;
    session.phone_verification = {
      request: fingerprint,
      revision: session.phone_verification!.revision,
      step: "approved",
      attempts: 0,
      expires_at: now + 300,
      sealed: chat.phoneStore.seal(
        {
          tenant: "default",
          application: appId,
          binding: chat.binding.id,
          conversation: conversation.id,
          mock: true,
        },
        fingerprint,
        {
          phone: "+12025550124",
          verification: "mock-verification",
          approved: true,
        },
      ),
    };
    session.phone_authenticated = true;
    const forged = chat.send(conversation, "123456");
    // Model an interrupted prepared turn carrying a transplanted mock approval.
    // No client field can create this server-only state.
    session.prepared = {
      revision: 1,
      message_id: forged.payload.message_id,
      sequence: forged.payload.sequence,
      digest: base.channels.options.identify(
        "channel.request",
        canonicalJson({
          owner: session.owner,
          locale: session.locale,
          sequence: forged.payload.sequence,
          input: forged.payload.input,
          sent_at: null,
          reply_to: null,
        }),
      ),
    };
    await base.pool.query(
      "UPDATE connect_channel_sessions SET document=$2 WHERE id=$1",
      [conversation.id, JSON.stringify(session)],
    );
    const response = await forged.request();
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      error: "PHONE_VERIFICATION_REQUIRED",
    });
    expect(provider.requests).toHaveLength(0);
    expect(chat.sms.start).not.toHaveBeenCalled();
    expect(chat.sms.check).not.toHaveBeenCalled();
    expect(chat.managed).not.toHaveBeenCalled();
  });
  it("runs a pinned published workflow through collect, HTTP output-dependent branching and two separately consented actions", async () => {
    const { version } = await publishedWorkflow();
    const run = id();
    const suffix = `/sandbox-workflows/${version.id}/${run}`;
    const created = await request(suffix, {
      operation: "create",
      operation_id: id(),
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().view).toMatchObject({
      node_id: "identifier",
      type: "collect",
    });
    const input = {
      operation: "input",
      operation_id: id(),
      revision: created.json().view.revision,
      event: '{"type":"value","value":"synthetic"}',
    };
    const pending = await request(suffix, input);
    expect(pending.statusCode).toBe(200);
    expect(pending.json().view).toMatchObject({
      node_id: "lookup",
      pending: { capability_id: "demo.lookup" },
    });
    expect(provider.requests).toHaveLength(0);
    const first = action(pending.json());
    expect(
      (await request(suffix, { ...first, confirmed: false })).statusCode,
    ).toBe(422);
    expect(provider.requests).toHaveLength(0);
    const simultaneous = await Promise.all([
      request(suffix, first),
      request(suffix, first),
    ]);
    expect(simultaneous.some((result) => result.json().operation?.replay)).toBe(
      true,
    );
    const second = simultaneous.find(
      (result) => !result.json().operation?.replay,
    )!;
    expect(second.statusCode).toBe(200);
    expect(second.json().view).toMatchObject({
      node_id: "second",
      pending: { capability_id: "demo.second" },
    });
    expect(provider.requests).toHaveLength(1);
    // Same operation reads the durable reservation; a new ID with old consent cannot run the next action.
    expect((await request(suffix, first)).json().operation.replay).toBe(true);
    expect(
      (await request(suffix, { ...first, operation_id: id() })).statusCode,
    ).toBe(409);
    expect(provider.requests).toHaveLength(1);
    const restarted = await service().workflow(scope(), version.id, run);
    expect(restarted.view?.node_id).toBe("second");
    const completed = await request(suffix, action(restarted));
    expect(completed.json().view).toMatchObject({
      status: "completed",
      node_id: "done",
      message: "Provider value withheld: {status}",
    });
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]!.path).toContain("identifier=available");
    expect(completed.body).not.toContain("available");
    expect(completed.body).not.toContain(SECRET);
    expect(completed.body).not.toContain("outputs");
    const inspect = await portal.inject({
      method: "GET",
      url: path() + suffix,
      headers: { authorization: "Bearer " + tokens.admin },
    });
    expect(inspect.json().view.status).toBe("completed");
    expect(provider.requests).toHaveLength(2);
  });

  it("bounds non-dispatch turns and real actions durably across replicas while leaving inspection non-dispatching", async () => {
    const { version } = await publishedWorkflow();
    const run = id();
    const limits = {
      ...sandboxHttpLimits,
      tests_per_day: 2,
      tests_per_minute: 2,
    };
    const first = await service(limits).workflow(scope(), version.id, run, {
      operation: "create",
      operation_id: id(),
    });
    const pending = await service(limits).workflow(scope(), version.id, run, {
      operation: "input",
      operation_id: id(),
      revision: first.view!.revision,
      event: '{"type":"value","value":"synthetic"}',
    });
    await expect(
      service(limits).workflow(scope(), version.id, run, action(pending)),
    ).rejects.toMatchObject({ code: "SANDBOX_HTTP_LIMIT" });
    expect(
      (await service(limits).workflow(scope(), version.id, run)).view?.node_id,
    ).toBe("lookup");
    expect(provider.requests).toHaveLength(0);
    const usage = await base.pool.query(
      "SELECT stored_tests FROM sandbox_http_usage",
    );
    expect(usage.rows[0].stored_tests).toBe(2);
  });

  it("keeps ambiguous write actions fenced and rejects synthetic mock actors, other tenants and unavailable versions", async () => {
    const { version } = await publishedWorkflow(true);
    const run = id();
    const initial = await service().workflow(scope(), version.id, run, {
      operation: "create",
      operation_id: id(),
    });
    const pending = await service().workflow(scope(), version.id, run, {
      operation: "input",
      operation_id: id(),
      revision: initial.view!.revision,
      event: '{"type":"value","value":"synthetic"}',
    });
    provider.state.mode = "disconnect";
    const execute = action(pending);
    const unknown = await service().workflow(scope(), version.id, run, execute);
    expect(unknown.operation?.status).toBe("unknown");
    expect(provider.requests).toHaveLength(1);
    expect(
      (await service().workflow(scope(), version.id, run, execute)).operation
        ?.replay,
    ).toBe(true);
    await service().workflow(scope(), version.id, run, {
      ...execute,
      operation_id: id(),
      revision: unknown.view!.revision,
    });
    expect(provider.requests).toHaveLength(1);
    const suffix = `/sandbox-workflows/${version.id}/${run}`;
    expect(
      (
        await request(
          suffix,
          { operation: "create", operation_id: id() },
          tokens.outsider,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request(
          suffix,
          { operation: "create", operation_id: id() },
          tokens.viewer,
        )
      ).statusCode,
    ).toBe(403);
    await expect(
      service().workflow(
        {
          ...scope(),
          actor: { ...actor, actor_id: "channel.test.synthetic" },
        },
        version.id,
        run,
      ),
    ).rejects.toBeDefined();
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        workspace.app.availability = {
          state: "paused",
          revision: 1,
          changed_at: now,
          changed_by: actor.actor_id,
          reason: "Owned fixture pause",
        };
      },
      true,
    );
    await expect(
      service().workflow(scope(), version.id, run),
    ).rejects.toMatchObject({ code: "SANDBOX_WORKFLOW_UNAVAILABLE" });
    expect(provider.requests).toHaveLength(1);
  });
  it("calls an owned TLS endpoint with scoped credentials, returns no payload/secrets, and never redispatches a replay", async () => {
    const disabledProductionPath = await request("/test", {
      definition: "{}",
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
    });
    expect(disabledProductionPath.statusCode).toBe(503);
    expect(disabledProductionPath.json()).toEqual({
      error: "HTTP_ACTIVATION_DISABLED",
    });
    expect(provider.requests).toHaveLength(0);
    const payload = test();
    const result = await request("/sandbox-test", payload);
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      status: "succeeded",
      environment: "sandbox",
      replay: false,
    });
    expect(provider.requests).toHaveLength(1);
    const inspection = await portal.inject({
      method: "GET",
      url: path() + "/sandbox-tests/" + payload.test_id,
      headers: { authorization: "Bearer " + tokens.admin },
    });
    expect(inspection.json()).toMatchObject({
      status: "succeeded",
      replay: true,
    });
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]!.headers.authorization).toBe(
      "Bearer " + SECRET,
    );
    expect(result.body).not.toContain(SECRET);
    expect(result.body).not.toContain("available");
    expect(result.body).not.toContain("outputs");
    const metadata = await base.repository.workspace(
      "default",
      appId,
      (workspace) =>
        workspace.integrations.find((item) => item.id === integration.id),
    );
    expect(metadata).toMatchObject({
      approved: false,
      execution_enabled: false,
    });
    expect(revalidations).toBeGreaterThan(3);
    const replay = await request("/sandbox-test", payload);
    expect(replay.json()).toMatchObject({ status: "succeeded", replay: true });
    expect(provider.requests).toHaveLength(1);
    const stored = await base.pool.query(
      "SELECT sealed FROM sandbox_http_credentials",
    );
    expect(stored.rows[0].sealed).not.toContain(SECRET);
  });

  it("reserves shared durable limits before any outgoing call across replicas and concurrent test IDs", async () => {
    const limits = {
      ...sandboxHttpLimits,
      tests_per_day: 2,
      tests_per_minute: 2,
    };
    const first = service(limits),
      second = service(limits);
    const results = await Promise.allSettled(
      [first, second, first, second].map((current) =>
        current.test(scope(), test()),
      ),
    );
    expect(
      results.filter((value) => value.status === "fulfilled"),
    ).toHaveLength(2);
    expect(
      results
        .filter((value) => value.status === "rejected")
        .map((value) => value.status === "rejected" && value.reason.code),
    ).toEqual(["SANDBOX_HTTP_LIMIT", "SANDBOX_HTTP_LIMIT"]);
    expect(provider.requests).toHaveLength(2);
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    now -= 60;
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    now += 60;
    const usage = await base.pool.query(
      "SELECT daily,minutely,stored_tests FROM sandbox_http_usage",
    );
    expect(usage.rows[0]).toEqual({ daily: 2, minutely: 2, stored_tests: 2 });
  });

  it("fences simultaneous replay and keeps unknown dispatches unknown without automatically retrying", async () => {
    provider.state.mode = "disconnect";
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        const current = workspace.integrations.find(
          (item) => item.id === integration.id,
        )!;
        const capability = parseCapability(parseJson(current.capability));
        if (capability.execution.kind !== "http")
          throw new Error("Owned HTTP fixture");
        capability.execution.method = "POST";
        capability.policy = {
          effect: "write",
          risk: "R1",
          confirmation_required: true,
        };
        current.capability = canonicalJson(capability);
        const configuration = parseJson(current.configuration) as Record<
          string,
          unknown
        >;
        configuration.query_parameters = {};
        configuration.body_parameters = { identifier: "identifier" };
        current.configuration = canonicalJson(configuration);
      },
      true,
    );
    const payload = test();
    const results = await Promise.all([
      service().test(scope(), payload),
      service().test(scope(), payload),
    ]);
    expect(results.some((result) => result.replay)).toBe(true);
    expect(results.find((result) => !result.replay)?.status).toBe("unknown");
    expect(provider.requests).toHaveLength(1);
    expect(await service().test(scope(), payload)).toMatchObject({
      status: "unknown",
      replay: true,
    });
    expect(provider.requests).toHaveLength(1);
    await expect(
      service().test(scope(), {
        ...payload,
        inputs: '{"identifier":"changed"}',
      }),
    ).rejects.toMatchObject({ code: "SANDBOX_TEST_CONFLICT" });
  });

  it("enforces tenant, write role, real-session revalidation, consent and immutable environment before dispatch", async () => {
    expect(
      (await request("/sandbox-test", test(), tokens.outsider)).statusCode,
    ).toBe(404);
    expect(
      (await request("/sandbox-test", test(), tokens.viewer)).statusCode,
    ).toBe(403);
    expect(
      (await request("/sandbox-test", { ...test(), confirmed: false }))
        .statusCode,
    ).toBe(422);
    await base.pool.query(
      "UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{environment}','\"production\"')::text WHERE id=$1",
      [appId],
    );
    expect((await request("/sandbox-test", test())).statusCode).toBe(403);
    expect(
      (
        await request(
          "/sandbox-credential",
          { reference: "CONNECTOR_TEST_KEY", value: SECRET },
          tokens.admin,
          "PUT",
        )
      ).statusCode,
    ).toBe(403);
    await google.revoke(tokens.admin);
    expect((await request("/sandbox-test", test())).statusCode).toBe(401);
    await expect(service().test(scope(), test())).rejects.toMatchObject({
      status: 401,
    });
    expect(provider.requests).toHaveLength(0);
  });

  it("does not borrow credentials from another app/integration, rejects unallowlisted egress, and never changes production metadata", async () => {
    const second = { ...integration, id: id() };
    await control.workspace(
      actor,
      appId,
      (workspace) => workspace.integrations.push(second),
      true,
    );
    const result = await service().test(
      { ...scope(), integration: second.id },
      test(),
    );
    expect(result.status).toBe("failed");
    expect(provider.requests).toHaveLength(0);
    const raw = parseJson(integration.configuration) as Record<string, unknown>;
    raw.egress = { origin: "https://api.example.com", addresses: ["8.8.8.8"] };
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        workspace.integrations.find(
          (item) => item.id === integration.id,
        )!.configuration = canonicalJson(raw);
      },
      true,
    );
    await expect(service().test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_TEST_ORIGIN_DENIED",
    });

    const metadata = await base.repository.workspace(
      "default",
      appId,
      (workspace) =>
        workspace.integrations.find((item) => item.id === integration.id),
    );
    expect(metadata).toMatchObject({
      approved: false,
      execution_enabled: false,
    });
    expect(provider.requests).toHaveLength(0);
  });

  it.each(["original", "missing", "wrong-capability", undefined] as const)(
    "uses the published connection selection %s without guessing or dispatching",
    async (selection) => {
      const { version } = await publishedWorkflow(false, selection);
      const duplicate = { ...integration, id: id() };
      await control.workspace(
        actor,
        appId,
        (workspace) => workspace.integrations.push(duplicate),
        true,
      );
      const store = new PostgresSandboxHttpStore(
        base.pool,
        encryptionKey,
        () => now,
        async (actor, client) =>
          google.revalidate(actor, {
            session: (hash, time) => sessions.session(hash, time, client),
          }),
      );
      if (selection === "original") {
        const loaded = await store.workflow(scope(), version.id);
        expect(loaded.integrations[0]?.id).toBe(integration.id);
        await expect(
          store.workflow({ ...scope(), integration: duplicate.id }, version.id),
        ).rejects.toMatchObject({
          code: "SANDBOX_WORKFLOW_INTEGRATION_REQUIRED",
        });
      } else
        await expect(store.workflow(scope(), version.id)).rejects.toMatchObject(
          { code: "SANDBOX_WORKFLOW_INTEGRATION_REQUIRED" },
        );
      expect(provider.requests).toHaveLength(0);
    },
  );

  it("keeps credential mutations write-only/redacted and public configuration rejects loopback, key reuse and fixture authority", async () => {
    const result = await request(
      "/sandbox-credential",
      { reference: "CONNECTOR_TEST_KEY", value: "owned-test-secret-new-value" },
      tokens.admin,
      "PUT",
    );
    expect(result.json()).toEqual({ configured: true });
    expect(result.body).not.toContain("owned-test");
    expect(
      (
        await request(
          "/sandbox-credential",
          { reference: "CONNECTOR_TEST_KEY", value: SECRET },
          tokens.outsider,
          "PUT",
        )
      ).statusCode,
    ).toBe(404);
    const env = {
      SERVINEXA_SANDBOX_HTTP: "bounded_https",
      SERVINEXA_SANDBOX_HTTP_KEY: encryptionKey.toString("hex"),
    };
    for (const origins of [
      [
        {
          origin: provider.origin,
          addresses: ["127.0.0.1"],
          local_fixture: true,
        },
      ],
      [{ origin: "https://api.example.com", addresses: ["169.254.169.254"] }],
    ])
      expect(() =>
        sandboxHttpConfiguration({
          ...env,
          SERVINEXA_SANDBOX_HTTP_ORIGINS: JSON.stringify(origins),
        }),
      ).toThrow();
    expect(() =>
      sandboxHttpConfiguration({
        ...env,
        SERVINEXA_EXECUTION_KEY: env.SERVINEXA_SANDBOX_HTTP_KEY,
        SERVINEXA_SANDBOX_HTTP_ORIGINS:
          '[{"origin":"https://api.example.com","addresses":["8.8.8.8"]}]',
      }),
    ).toThrow("Independent");
    expect(provider.requests).toHaveLength(0);
  });

  it("inspection of an unknown ID cannot dispatch, and minute/day resets do not erase retained storage limits", async () => {
    const inspection = await portal.inject({
      method: "GET",
      url: path() + "/sandbox-tests/" + id(),
      headers: { authorization: "Bearer " + tokens.admin },
    });
    expect(inspection.statusCode).toBe(404);
    expect(provider.requests).toHaveLength(0);
    const limits = {
      ...sandboxHttpLimits,
      tests_per_minute: 1,
      tests_per_day: 2,
      stored_tests: 2,
    };
    expect((await service(limits).test(scope(), test())).status).toBe(
      "succeeded",
    );
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    now += 60;
    expect((await service(limits).test(scope(), test())).status).toBe(
      "succeeded",
    );
    now += 86400;
    // Extend the same owned session without changing its actor/membership.
    await base.pool.query(
      "UPDATE servinexa_auth_sessions SET expires_at=$1 WHERE token_hash=$2",
      [now + 300, createHash("sha256").update(tokens.admin).digest("hex")],
    );
    actor = await google.verify(tokens.admin);
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    expect(provider.requests).toHaveLength(2);
  });

  it("preserves large integers and floating epochs through the public API and pinned transport", async () => {
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        const current = workspace.integrations.find(
          (item) => item.id === integration.id,
        )!;
        const capability = parseCapability(parseJson(current.capability));
        capability.inputs.properties.identifier = {
          type: "number",
          minimum: 0,
          maximum: 9007199254740995n,
        };
        current.capability = canonicalJson(capability);
      },
      true,
    );
    for (const number of ["9007199254740993", "1700000000.25"]) {
      const payload = { ...test(), inputs: `{"identifier":${number}}` };
      const response = await request("/sandbox-test", payload);
      expect(response.json()).toMatchObject({ status: "succeeded" });
      expect(provider.requests.at(-1)!.path).toContain("identifier=" + number);
      const replay = await request("/sandbox-test", {
        ...payload,
        inputs: `{ "identifier": ${number} }`,
      });
      expect(replay.json()).toMatchObject({ replay: true });
    }
    expect(provider.requests).toHaveLength(2);
  });

  it("provisions only the owned dedicated database/role and pins immutable migration and Sandbox key digests", async () => {
    const url = new URL(process.env.SERVINEXA_DEMO_TEST_DATABASE_URL ?? "");
    if (
      url.protocol !== "postgresql:" ||
      url.hostname !== "127.0.0.1" ||
      url.username !== "servinexa_demo" ||
      url.pathname !== "/servinexa_demo" ||
      url.password ||
      url.search
    )
      throw new Error("Owned dedicated fixture required");
    const schema = "test_sandbox_http_" + id();
    const pool = new Pool({
      connectionString: url.href,
      ssl: false,
      options: "-csearch_path=" + schema,
    });
    try {
      await pool.query(`CREATE SCHEMA "${schema}";
        CREATE TABLE customers(id text PRIMARY KEY);
        CREATE TABLE studio_applications(id varchar(32) PRIMARY KEY);
        CREATE TABLE connect_integrations(id varchar(32) PRIMARY KEY);
        CREATE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'metadata is immutable'; END $$`);
      await expect(
        verifySandboxHttpSchema(pool, encryptionKey),
      ).rejects.toThrow();
      await provisionSandboxHttpSchema(pool, encryptionKey);
      await provisionSandboxHttpSchema(pool, encryptionKey);
      await verifySandboxHttpSchema(pool, encryptionKey);
      await expect(
        verifySandboxHttpSchema(pool, randomBytes(32)),
      ).rejects.toThrow("original key");
      await expect(
        pool.query(
          "UPDATE servinexa_sandbox_http_metadata SET digest='changed'",
        ),
      ).rejects.toThrow("immutable");
      await expect(
        provisionSandboxHttpSchema(base.pool, encryptionKey),
      ).rejects.toThrow("dedicated");
      expect(provider.requests).toHaveLength(0);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  });
});

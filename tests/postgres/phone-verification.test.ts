import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/app.js";
import { PostgresPhoneVerificationStore } from "../../apps/api/src/infrastructure/phone-verification-store.js";
import { PhoneVerification } from "../../apps/api/src/application/phone-verification.js";
import { PhoneVerificationTests } from "../../apps/api/src/application/phone-verification-test.js";
import { CanonicalChannels } from "../../apps/api/src/application/channels.js";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS, WHATSAPP_ACCOUNT } from "../control/fixture-data.js";
import {
  provisionPhoneVerificationSchema,
  verifyPhoneVerificationSchema,
} from "../../apps/api/src/bootstrap/phone-verification-schema.js";

describe("owned PostgreSQL phone verification", () => {
  let s: Awaited<ReturnType<typeof controlSystem>>;
  let app: ReturnType<typeof createApp>;
  let store: PostgresPhoneVerificationStore;
  let application: string;
  let versionId: string;
  const account = "AC" + "a".repeat(32);
  const service = "VA" + "b".repeat(32);
  const token = "c".repeat(32);
  const headers = { authorization: "Bearer " + CONTROL_TOKENS.admin };
  const provider = {
    start: vi.fn(async () => "VE" + "e".repeat(32)),
    check: vi.fn(
      async (
        _credentials: unknown,
        _verification: string,
        _phone: string,
        code: string,
      ) => code === "923741",
    ),
  };
  let connectionTests: PhoneVerificationTests;
  beforeAll(async () => {
    s = await controlSystem();
    await s.pool.query(
      readFileSync(
        "apps/api/migrations/phone-verification/0001_twilio_verify.sql",
        "utf8",
      ),
    );
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    application = (await s.control.createApplication(actor, "OTP fixture", ""))
      .id;
    const template = s.templates[1]!;
    const raw = JSON.parse(template.capabilities) as {
      id: string;
      contract_version: string;
    }[];
    for (const capability of raw)
      await s.control.integration(actor, application, {
        name: "Mock",
        mode: "mock",
        capability: JSON.stringify(capability),
        response:
          template.responses[
            capability.id + ":" + capability.contract_version
          ]!,
        configuration: "{}",
      });
    const draft = await s.control.saveDraft(actor, application, {
      ...template,
      title: "OTP flow",
      base_version: 0,
    });
    versionId = (
      await s.control.publish(actor, application, draft.id, draft.revision)
    ).id;
    store = new PostgresPhoneVerificationStore(
      s.pool,
      s.key,
      s.control.options.clock,
      async () => {},
    );
    connectionTests = new PhoneVerificationTests(
      store,
      new PhoneVerification(store, provider, s.control.options.clock),
    );
    app = createApp(s.control, {
      phoneVerification: store,
      phoneVerificationTests: connectionTests,
    });
    await app.ready();
  });
  it("tests customer-owned SMS with explicit consent, durable deduplication and private test-only proof", async () => {
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    const application = (
      await s.control.createApplication(actor, "SMS connection fixture", "")
    ).id;
    await store.configure(actor, application, {
      revision: 0,
      enabled: true,
      account_sid: account,
      service_sid: service,
      auth_token: token,
    });
    const id = randomBytes(16).toString("hex");
    const url = `/control/api/connect/apps/${application}/phone-verification/tests/${id}`;
    const send = { operation: "send", phone: "+12025550124", consent: true };
    const post = (payload: object, auth = headers) =>
      app.inject({ method: "POST", url, headers: auth, payload });
    expect(
      (await post({ operation: "send", phone: send.phone })).statusCode,
    ).toBe(422);
    expect(
      (await post(send, { authorization: "Bearer " + CONTROL_TOKENS.editor }))
        .statusCode,
    ).toBe(403);
    const before = (
      await s.pool.query("SELECT count(*) count FROM runtime_invocations")
    ).rows[0].count;
    let finish: (value: string) => void = () => {};
    provider.start.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const sending = post(send);
    let busy: Awaited<ReturnType<typeof post>>;
    try {
      await vi.waitFor(() => expect(provider.start).toHaveBeenCalledTimes(1));
      busy = await post(send);
    } finally {
      finish("VE" + "e".repeat(32));
    }
    const sent = [await sending, busy!];
    expect(sent.map((response) => response.statusCode).sort()).toEqual([
      200, 409,
    ]);
    for (const response of [
      sent.find((response) => response.statusCode === 200)!,
      await post(send),
    ]) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id, status: "code" });
      expect(response.body).not.toContain(send.phone);
      expect(response.body).not.toContain("VE" + "e".repeat(32));
    }
    expect(provider.start).toHaveBeenCalledTimes(1);
    await expect(
      connectionTests.run(
        { ...actor, actor_id: "another-admin" },
        application,
        id,
        { operation: "check", code: "923741" },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      (await post({ operation: "resend", consent: true })).json(),
    ).toMatchObject({ status: "code", error: "limited" });
    expect(provider.start).toHaveBeenCalledTimes(1);
    expect(
      (await post({ operation: "check", code: "000000" })).json(),
    ).toMatchObject({ status: "code", error: "invalid" });
    const approved = await post({ operation: "check", code: "923741" });
    expect(approved.json()).toMatchObject({ status: "approved" });
    expect(approved.body).not.toContain("923741");
    const row = (
      await s.pool.query(
        "SELECT state FROM servinexa_phone_verification_tests WHERE id=$1",
        [id],
      )
    ).rows[0].state;
    expect(JSON.stringify(row)).not.toContain("923741");
    expect(JSON.stringify(row)).not.toContain(send.phone);
    expect(() =>
      store.open(
        {
          tenant: "default",
          application,
          binding: "a".repeat(32),
          conversation: id,
          mock: false,
        },
        row.request,
        row.sealed,
      ),
    ).toThrow();
    expect(
      (await s.pool.query("SELECT count(*) count FROM runtime_invocations"))
        .rows[0].count,
    ).toBe(before);
    await s.pool.query(
      "UPDATE servinexa_phone_verification_tests SET state=jsonb_set(state,'{expires_at}',$2::jsonb) WHERE id=$1",
      [id, JSON.stringify(s.control.options.clock() - 1)],
    );
    expect((await post(send)).json()).toMatchObject({
      status: "phone",
      error: "expired",
    });
    expect(provider.start).toHaveBeenCalledTimes(1);
  });
  afterAll(async () => {
    await app?.close();
    await s?.app.close();
    await s?.pool.end();
  });
  it("saves encrypted write-only tenant/app credentials with optimistic concurrency and admin permissions", async () => {
    const url = `/control/api/connect/apps/${application}/phone-verification`;
    const response = await app.inject({
      method: "PUT",
      url,
      headers,
      payload: {
        revision: 0,
        enabled: true,
        account_sid: account,
        service_sid: service,
        auth_token: token,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      enabled: true,
      revision: 1,
      credential_configured: true,
    });
    expect(response.body).not.toContain(token);
    expect((await app.inject({ url, headers })).body).not.toContain(token);
    expect(
      (
        await app.inject({
          method: "PUT",
          url,
          headers,
          payload: {
            revision: 0,
            enabled: true,
            account_sid: account,
            service_sid: service,
            auth_token: token,
          },
        })
      ).statusCode,
    ).toBe(409);
    const editor = await s.identity.verify(CONTROL_TOKENS.editor);
    await expect(
      store.configure(editor, application, {
        revision: 1,
        enabled: true,
        account_sid: account,
        service_sid: service,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      store.settings({ ...editor, tenant_id: "other" }, application),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const row = (
      await s.pool.query(
        "SELECT sealed_token FROM servinexa_phone_verification WHERE application_id=$1",
        [application],
      )
    ).rows[0];
    expect(row.sealed_token).not.toContain(token);
    const scope = {
      tenant: "default",
      application,
      binding: "binding",
      conversation: "conversation",
      mock: false,
    };
    expect((await store.configuration(scope)).auth_token).toBe(token);
    const sealed = store.seal(scope, "request", {
      approved: true,
      phone: "+12025550123",
    });
    expect(sealed).not.toContain("+12025550123");
    expect(() =>
      store.open({ ...scope, mock: true }, "request", sealed),
    ).toThrow();
    expect(() =>
      store.open({ ...scope, conversation: "other" }, "request", sealed),
    ).toThrow();
    expect(() => store.open(scope, "other-request", sealed)).toThrow();
    expect(() => store.open(scope, "request", sealed.slice(1))).toThrow();
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    await store.configure(actor, application, {
      revision: 1,
      enabled: false,
      account_sid: account,
      service_sid: service,
    });
    await expect(store.configuration(scope)).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_NOT_CONFIGURED",
    });
    await store.configure(actor, application, {
      revision: 2,
      enabled: true,
      account_sid: account,
      service_sid: service,
    });
    await Promise.all(
      Array.from({ length: 3 }, () =>
        store.limit(scope, "+12025550123", "send"),
      ),
    );
    await expect(
      store.limit(scope, "+12025550123", "send"),
    ).rejects.toMatchObject({ code: "PHONE_VERIFICATION_LIMIT" });
    expect(
      (
        await s.pool.query(
          "SELECT subject FROM servinexa_phone_verification_usage",
        )
      ).rows.every((value) => !value.subject.includes("12025550123")),
    ).toBe(true);
  });
  it("purges expired private tests in bounded batches without deleting current tests or credentials", async () => {
    const now = s.control.options.clock();
    await s.pool.query(
      `INSERT INTO servinexa_phone_verification_tests
       SELECT 'default',$1,md5('cleanup:'||n),'synthetic-admin','{}'::jsonb,$2
       FROM generate_series(1,1002) n`,
      [application, now - 86401],
    );
    await s.pool.query(
      `INSERT INTO servinexa_phone_verification_tests VALUES
       ('default',$1,md5('cleanup-current'),'synthetic-admin','{}'::jsonb,$2)`,
      [application, now + 300],
    );
    await s.pool.query(
      `INSERT INTO servinexa_phone_verification_usage VALUES
       ('default',$1,'send','cleanup-expired',$2,1)`,
      [application, Math.floor(now - 172801)],
    );
    const first = await store.purge();
    expect(first).toEqual({ tests: 1000, usage: 1 });
    expect((await store.purge()).tests).toBe(2);
    expect(
      (
        await store.settings(
          await s.identity.verify(CONTROL_TOKENS.admin),
          application,
        )
      ).credential_configured,
    ).toBe(true);
    expect(
      (
        await s.pool.query(
          "SELECT count(*) n FROM servinexa_phone_verification_tests WHERE id=md5('cleanup-current')",
        )
      ).rows[0].n,
    ).toBe("1");
    expect((await store.purge()).tests).toBe(0);
  });
  it("inserts a persistent implicit step after confirmation, keeps OTP out of the journal, and resumes the same request once", async () => {
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    const binding = await s.channels.bind(actor, application, {
      channel: "web_chat",
      version_id: versionId,
      name: "OTP chat",
    });
    const gate = new PhoneVerification(
      store,
      {
        start: async () => {
          throw new Error("Preview must never send SMS");
        },
        check: async () => {
          throw new Error("Preview must never call Twilio");
        },
      },
      s.control.options.clock,
    );
    const channels = new CanonicalChannels({
      ...s.channels.options,
      phoneVerification: gate,
    });
    let view = await channels.startChat(actor, binding.id, "otp-browser", "en");
    let sequence = 0;
    const send = async (input: Parameters<typeof channels.chat>[4]) => {
      sequence++;
      view = await channels.chat(
        actor,
        view.id,
        "otp-" + view.id + "-" + sequence,
        sequence,
        input,
      );
      return view;
    };
    expect(view.interaction.type).toBe("collect");
    await send({ type: "text", text: "Synthetic category" });
    await send({ type: "text", text: "Synthetic description" });
    expect(view.interaction.type).toBe("confirmation");
    await send({ type: "confirmation", confirmed: true });
    expect(view.interaction).toMatchObject({
      type: "collect",
      input_purpose: "phone_number",
    });
    expect(
      (await channels.chat(actor, view.id)).interaction.input_purpose,
    ).toBe("phone_number");
    expect(
      (
        await s.pool.query(
          "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
          [view.id],
        )
      ).rows[0].attempts,
    ).toBe(0);
    await send({ type: "text", text: "+12025550123" });
    expect(view.interaction.input_purpose).toBe("otp");
    await send({ type: "text", text: "654321" });
    expect(view.interaction.input_purpose).toBe("otp");
    await send({ type: "text", text: "123456" });
    expect(view.interaction.type).toBe("end");
    const replay = await channels.chat(
      actor,
      view.id,
      "otp-" + view.id + "-" + sequence,
      sequence,
      { type: "text", text: "123456" },
    );
    expect(replay).toEqual(view);
    const rows = await s.pool.query(
      "SELECT state FROM runtime_conversations WHERE id=$1",
      [view.id],
    );
    expect(JSON.stringify(rows.rows)).not.toContain("+12025550123");
    expect(JSON.stringify(rows.rows)).not.toContain("654321");
    const stored = await s.pool.query(
      "SELECT document FROM connect_channel_sessions WHERE id=$1",
      [view.id],
    );
    expect(JSON.stringify(stored.rows)).not.toContain("654321");
    expect(
      (
        await s.pool.query(
          "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
          [view.id],
        )
      ).rows[0].attempts,
    ).toBe(1);
    view = await channels.startChat(actor, binding.id, "otp-cancel", "en");
    sequence = 0;
    await send({ type: "text", text: "Synthetic category" });
    await send({ type: "text", text: "Synthetic description" });
    await send({ type: "confirmation", confirmed: true });
    await send({ type: "text", text: "0" });
    expect(view.interaction).toMatchObject({
      type: "end",
      message: "Request cancelled.",
    });
    expect((await channels.chat(actor, view.id)).interaction.type).toBe("end");
    expect(
      (
        await s.pool.query(
          "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
          [view.id],
        )
      ).rows[0].attempts,
    ).toBe(0);
  });
  it("exempts verified phone-based WhatsApp senders but challenges opaque WhatsApp user IDs", async () => {
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    await s.channels.bind(actor, application, {
      channel: "whatsapp",
      version_id: versionId,
      account_id: WHATSAPP_ACCOUNT,
      name: "Phone identity fixture",
    });
    const gate = new PhoneVerification(
      store,
      {
        start: async () => {
          throw new Error("No SMS in simulation");
        },
        check: async () => {
          throw new Error("No Twilio checks in simulation");
        },
      },
      s.control.options.clock,
    );
    const channels = new CanonicalChannels({
      ...s.channels.options,
      phoneVerification: gate,
    });
    for (const sender of ["12025550123", "opaque-user"]) {
      let reply: Awaited<ReturnType<typeof channels.inbound>> | undefined;
      const inputs = [
        undefined,
        { type: "text" as const, text: "Synthetic category" },
        { type: "text" as const, text: "Synthetic description" },
        { type: "confirmation" as const, confirmed: true },
      ];
      for (const [sequence, input] of inputs.entries())
        reply = await channels.inbound(WHATSAPP_ACCOUNT, {
          kind: "message",
          event_id: sender + "-event-" + sequence,
          message_id: sender + "-message-" + sequence,
          sender,
          sequence,
          conversation_id: "otp-whatsapp-" + sender,
          sent_at: s.control.options.clock(),
          locale: "en",
          ...(input ? { input } : {}),
          ...(reply ? { reply_to: reply.outbound_id } : {}),
        });
      const last = await channels.options.store.session(
        reply!.conversation_id,
        async (session) => session!.last!,
      );
      expect(last.interaction.type).toBe(
        sender === "12025550123" ? "end" : "collect",
      );
      if (sender === "opaque-user")
        expect(last.interaction.input_purpose).toBe("phone_number");
    }
  });
  it("provisions additively and idempotently only on the owned dedicated database and retains key identity", async () => {
    await expect(
      provisionPhoneVerificationSchema(s.pool, s.key),
    ).rejects.toThrow("dedicated Servinexa");
    const address = new URL(process.env.SERVINEXA_DEMO_TEST_DATABASE_URL!);
    if (
      address.hostname !== "127.0.0.1" ||
      address.username !== "servinexa_demo" ||
      address.pathname !== "/servinexa_demo"
    )
      throw new Error("Owned dedicated fixture required");
    const schema = "phone_verify_fixture_" + randomBytes(8).toString("hex");
    const pool = new Pool({
      connectionString: address.href,
      max: 1,
      options: "-csearch_path=" + schema,
    });
    try {
      await pool.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        readFileSync("apps/api/migrations/demo/0000_baseline.sql", "utf8"),
      );
      await pool.query(
        readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
      );
      await pool.query(
        "INSERT INTO customers VALUES('retained','Retained fixture')",
      );
      await provisionPhoneVerificationSchema(pool, s.key);
      await provisionPhoneVerificationSchema(pool, s.key);
      await verifyPhoneVerificationSchema(pool, s.key);
      expect(
        (await pool.query("SELECT name FROM customers WHERE id='retained'"))
          .rows[0].name,
      ).toBe("Retained fixture");
      await expect(
        verifyPhoneVerificationSchema(pool, randomBytes(32)),
      ).rejects.toThrow("original key");
      await expect(
        pool.query("DELETE FROM servinexa_phone_verification_metadata"),
      ).rejects.toThrow("immutable");
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    }
  });
});

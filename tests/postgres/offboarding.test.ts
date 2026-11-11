import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ControlIdentity } from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { ApplicationOffboarding } from "../../apps/api/src/infrastructure/application-offboarding.js";
import { PostgresPhoneVerificationStore } from "../../apps/api/src/infrastructure/phone-verification-store.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { controlSystem } from "../control/support.js";

describe("explicit app offboarding on owned PostgreSQL", () => {
  let s: Awaited<ReturnType<typeof controlSystem>>;
  let portal: ReturnType<typeof createApp>;
  let admin: ControlIdentity;
  let phone: PostgresPhoneVerificationStore;
  const uid = () => randomBytes(16).toString("hex");
  beforeEach(async () => {
    s = await controlSystem();
    for (const migration of [
      "phone-verification/0001_twilio_verify",
      "providers/0001_onboarding",
      "sandbox/0002_http_tests",
    ])
      await s.pool.query(
        readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
      );
    admin = await s.identity.verify(CONTROL_TOKENS.admin);
    phone = new PostgresPhoneVerificationStore(
      s.pool,
      s.key,
      s.control.options.clock,
      async () => {},
    );
    portal = createApp(s.control, {
      applicationOffboarding: new ApplicationOffboarding(
        s.pool,
        s.control,
        s.control.options.clock,
        async () => {},
      ),
    });
  });
  afterEach(async () => {
    await portal.close();
    await s.app.close();
    await s.pool.end();
  });
  async function seed(name: string) {
    const app = await s.control.createApplication(admin, name, "");
    const template = s.templates[1]!;
    let integration = "";
    for (const capability of JSON.parse(template.capabilities) as {
      id: string;
      contract_version: string;
    }[]) {
      integration = (
        await s.control.integration(admin, app.id, {
          name: "Synthetic owned integration",
          mode: "mock",
          capability: JSON.stringify(capability),
          configuration: "{}",
          response:
            template.responses[
              capability.id + ":" + capability.contract_version
            ]!,
        })
      ).id;
    }
    const draft = await s.control.saveDraft(admin, app.id, {
      ...template,
      title: name,
      base_version: 0,
    });
    const version = await s.control.publish(
      admin,
      app.id,
      draft.id,
      draft.revision,
    );
    const binding = await s.channels.bind(admin, app.id, {
      channel: "web_chat",
      version_id: version.id,
      name: "Owned offboarding fixture",
    });
    await phone.configure(admin, app.id, {
      revision: 0,
      enabled: true,
      account_sid: "AC" + "a".repeat(32),
      service_sid: "VA" + "b".repeat(32),
      auth_token: "c".repeat(32),
    });
    const connection = uid();
    await s.pool.query(
      "INSERT INTO servinexa_provider_connections VALUES('default',$1,$2,$3)",
      [
        app.id,
        connection,
        { id: connection, purpose: "synthetic-offboarding-storage" },
      ],
    );
    await s.pool.query(
      "INSERT INTO servinexa_provider_credentials VALUES('default',$1,$2,'gateway_secret',$3)",
      [app.id, connection, randomBytes(64)],
    );
    await s.pool.query(
      "INSERT INTO sandbox_http_credentials VALUES('default',$1,$2,'owned-secret',$3)",
      [app.id, integration, "synthetic-sealed-owned-reference"],
    );
    return { app, version, binding };
  }
  const post = (
    app: string,
    name: string,
    token: string = CONTROL_TOKENS.admin,
  ) =>
    portal.inject({
      method: "POST",
      url: `/control/api/studio/apps/${app}/offboarding`,
      headers: { authorization: "Bearer " + token },
      payload: {
        confirmation_name: name,
        reason: "Synthetic customer exit instruction",
        revoke_credentials: true,
      },
    });
  async function counts(app: string) {
    return (
      await s.pool.query(
        `SELECT
       (SELECT count(*) FROM servinexa_provider_credentials WHERE application_id=$1) providers,
       (SELECT count(*) FROM servinexa_phone_verification WHERE application_id=$1) phone,
       (SELECT count(*) FROM sandbox_http_credentials WHERE application_id=$1) sandbox`,
        [app],
      )
    ).rows[0];
  }
  it("revokes only confirmed owned app credentials, permanently fences execution and preserves publication export and journals", async () => {
    const first = await seed("First owned application"),
      second = await seed("Other owned application");
    let view = await s.channels.startChat(
      admin,
      first.binding.id,
      "offboard-owned-browser",
      "en",
    );
    let sequence = 0;
    for (let turn = 0; turn < 4 && view.interaction.type !== "end"; turn++) {
      sequence++;
      view = await s.channels.chat(
        admin,
        view.id,
        "offboard-turn-" + sequence,
        sequence,
        view.interaction.type === "confirmation"
          ? { type: "confirmation", confirmed: true }
          : { type: "text", text: "Owned test request" },
      );
    }
    const journal = (
      await s.pool.query(
        "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
        [view.id],
      )
    ).rows;
    expect(journal.length).toBeGreaterThan(0);
    expect(
      (await post(first.app.id, first.app.name, CONTROL_TOKENS.editor))
        .statusCode,
    ).toBe(403);
    expect(
      (await post(first.app.id, first.app.name, CONTROL_TOKENS.outsider))
        .statusCode,
    ).toBe(404);
    expect((await post(first.app.id, "Wrong application")).statusCode).toBe(
      422,
    );
    expect(await counts(first.app.id)).toEqual({
      providers: "1",
      phone: "1",
      sandbox: "1",
    });
    const response = await post(first.app.id, first.app.name);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "archived",
      availability: { state: "unpublished" },
      offboarding: {
        requested_by: admin.actor_id,
        credentials_revoked_at: expect.any(Number),
      },
    });
    expect(await counts(first.app.id)).toEqual({
      providers: "0",
      phone: "0",
      sandbox: "0",
    });
    expect(await counts(second.app.id)).toEqual({
      providers: "1",
      phone: "1",
      sandbox: "1",
    });
    await expect(s.channels.chat(admin, view.id)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      s.control.lifecycle.assertServing(
        "default",
        first.app.id,
        first.version.id,
        true,
        "sandbox",
      ),
    ).rejects.toMatchObject({ code: "APPLICATION_OFFBOARDED" });
    const snapshot = await s.control.workspace(
      admin,
      first.app.id,
      (workspace) => ({
        version: workspace.versions[0],
        audit: structuredClone(workspace.audit),
      }),
    );
    expect(snapshot.version).toEqual(first.version);
    expect(
      (
        await s.pool.query(
          "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
          [view.id],
        )
      ).rows,
    ).toEqual(journal);
    expect((await post(first.app.id, first.app.name)).statusCode).toBe(200);
    expect(
      await s.control.workspace(
        admin,
        first.app.id,
        (workspace) => workspace.audit,
      ),
    ).toEqual(snapshot.audit);
    expect(
      (
        await portal.inject({
          method: "PATCH",
          url: `/control/api/studio/apps/${first.app.id}`,
          headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
          payload: { name: first.app.name, description: "", status: "active" },
        })
      ).json(),
    ).toMatchObject({ error: "APPLICATION_OFFBOARDED" });
  });
  it("archives before cleanup, rolls back a failed credential sweep and safely completes on explicit retry", async () => {
    const { app } = await seed("Retryable owned exit");
    await s.pool
      .query(`CREATE FUNCTION refuse_offboarding() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'synthetic cleanup interruption'; END $$;
      CREATE TRIGGER refuse_offboarding BEFORE DELETE ON servinexa_phone_verification
      FOR EACH ROW EXECUTE FUNCTION refuse_offboarding()`);
    const first = await post(app.id, app.name);
    expect(first.statusCode).toBe(503);
    expect(first.json()).toEqual({ error: "APPLICATION_OFFBOARDING_PENDING" });
    expect(
      await s.control.workspace(admin, app.id, (workspace) => workspace.app),
    ).toMatchObject({
      status: "archived",
      offboarding: { credentials_revoked_at: null },
    });
    expect(await counts(app.id)).toEqual({
      providers: "1",
      phone: "1",
      sandbox: "1",
    });
    await s.pool.query(
      "DROP TRIGGER refuse_offboarding ON servinexa_phone_verification; DROP FUNCTION refuse_offboarding()",
    );
    expect((await post(app.id, app.name)).statusCode).toBe(200);
    expect(await counts(app.id)).toEqual({
      providers: "0",
      phone: "0",
      sandbox: "0",
    });
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson,
  type ApplicationAvailability,
  type ChannelBinding,
  type ControlIdentity,
} from "@servinexa/contracts";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { controlFor, controlSystem } from "../control/support.js";

describe("published application availability on PostgreSQL", () => {
  let system: Awaited<ReturnType<typeof controlSystem>>;
  let admin: ControlIdentity;
  const request = (
    app: string,
    payload?: object,
    actor: keyof typeof CONTROL_TOKENS = "admin",
    query = "",
  ) =>
    system.app.inject({
      method: payload ? "PUT" : "GET",
      url: `/control/api/studio/apps/${app}/availability${query}`,
      headers: { authorization: `Bearer ${CONTROL_TOKENS[actor]}` },
      ...(payload ? { payload } : {}),
    });
  const create = async () => {
    const app = await system.control.createApplication(
      admin,
      "Availability fixture",
      "",
    );
    const draft = await system.control.saveDraft(admin, app.id, {
      title: "Availability fixture",
      base_version: 0,
      definition: canonicalJson({
        schema_version: "1.1",
        id: "availability.intake",
        name: "Availability fixture",
        entry: "start",
        default_locale: "en",
        variables: {},
        capability_refs: {},
        messages: { start: "Choose an option.", end: "Complete." },
        nodes: {
          start: {
            type: "menu",
            message: "start",
            choices: [{ id: "1", label: "Finish", target: "end" }],
          },
          end: { type: "end", message: "end" },
        },
      }),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
    });
    const first = await system.control.publish(
      admin,
      app.id,
      draft.id,
      draft.revision,
    );
    const next = await system.control.saveDraft(admin, app.id, {
      definition: first.definition,
      capabilities: first.capabilities,
      canvas: first.canvas,
      title: "Second version",
      base_version: 1,
    });
    const second = await system.control.publish(
      admin,
      app.id,
      next.id,
      next.revision,
    );
    return { app, first, second };
  };
  const bind = (app: string, version: string, name: string) =>
    system.channels.bind(admin, app, {
      name,
      channel: "web_chat",
      version_id: version,
    });
  const change = (
    app: string,
    state: "active" | "paused" | "unpublished",
    revision: number,
    version_id?: string,
  ) =>
    system.control.lifecycle.change(admin, app, {
      state,
      revision,
      reason: "Availability reviewed by the app owner",
      ...(version_id ? { version_id } : {}),
    });

  beforeAll(async () => {
    system = await controlSystem();
    admin = await system.identity.verify(CONTROL_TOKENS.admin);
  });
  afterAll(async () => {
    await system.app.close();
    await system.pool.query(`DROP SCHEMA "${system.schema}" CASCADE`);
    await system.pool.end();
  });

  it("requires a tenant administrator, a published scope and a valid reason", async () => {
    const { app, first } = await create();
    const payload = {
      state: "paused",
      revision: 0,
      reason: "Scheduled maintenance",
    };
    for (const role of ["editor", "viewer", "operator"] as const)
      expect((await request(app.id, payload, role)).statusCode).toBe(403);
    expect((await request(app.id, payload, "outsider")).statusCode).toBe(404);
    for (const reason of ["", " ", "x".repeat(2001), CONTROL_TOKENS.admin])
      expect((await request(app.id, { ...payload, reason })).statusCode).toBe(
        422,
      );
    expect(
      (await request(app.id, { ...payload, state: "deleted" })).statusCode,
    ).toBe(422);
    expect(
      (await request(app.id, { ...payload, version_id: "f".repeat(32) }))
        .statusCode,
    ).toBe(404);
    expect(
      (await request(app.id, undefined, "viewer", `?version_id=${first.id}`))
        .statusCode,
    ).toBe(200);
    expect(
      (await request(app.id, undefined, "admin", "?version_id=invalid"))
        .statusCode,
    ).toBe(422);
    const empty = await system.control.createApplication(
      admin,
      "Unpublished authoring",
      "",
    );
    expect((await request(empty.id, payload)).json()).toMatchObject({
      error: "NO_PUBLISHED_VERSION",
    });
  });

  it("serializes revision races, persists scoped audit and preserves immutable publications and bindings", async () => {
    const { app, first } = await create();
    const binding = await bind(app.id, first.id, "Immutable local binding");
    const before = await system.control.workspace(
      admin,
      app.id,
      (workspace) => ({
        versions: structuredClone(workspace.versions),
        bindings: structuredClone(workspace.bindings),
      }),
    );
    const initial = (await request(app.id)).json<ApplicationAvailability>();
    expect(initial).toMatchObject({
      scope: "app",
      version: 2,
      version_id: null,
      binding_count: 1,
      availability: {
        state: "active",
        revision: 0,
        changed_at: null,
        changed_by: null,
        reason: "",
      },
    });
    const results = await Promise.all([
      request(app.id, { state: "paused", revision: 0, reason: "Maintenance" }),
      request(app.id, {
        state: "unpublished",
        revision: 0,
        reason: "Withdrawal",
      }),
    ]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([
      200, 409,
    ]);
    expect(
      results.find((result) => result.statusCode === 409)!.json(),
    ).toMatchObject({ error: "AVAILABILITY_CONFLICT" });
    const current = results
      .find((result) => result.statusCode === 200)!
      .json<ApplicationAvailability>();
    expect(
      (
        await request(app.id, {
          state: current.availability.state,
          revision: 1,
          reason: "No change",
        })
      ).json(),
    ).toMatchObject({ error: "AVAILABILITY_UNCHANGED" });
    const scoped = await change(app.id, "unpublished", 0, first.id);
    expect(scoped).toMatchObject({
      scope: "version",
      version: 1,
      version_id: first.id,
      binding_count: 1,
      availability: { state: "unpublished", revision: 1 },
      application_availability: current.availability,
    });
    await system.control.workspace(admin, app.id, (workspace) => {
      expect(workspace.versions).toEqual(before.versions);
      expect(workspace.bindings).toEqual(before.bindings);
      expect(workspace.bindings[0]!.id).toBe(binding.id);
      const audit = workspace.audit.filter((item) => item.details);
      expect(audit).toHaveLength(2);
      expect(
        audit.find((item) => item.details!.scope === "version"),
      ).toMatchObject({
        resource_id: first.id,
        actor_id: admin.actor_id,
        details: {
          previous_state: "active",
          state: "unpublished",
          version_id: first.id,
        },
      });
    });
    const replacement = controlFor(system.pool, Buffer.from(system.key));
    try {
      expect(
        await replacement.control.lifecycle.get(admin, app.id, first.id),
      ).toEqual(scoped);
    } finally {
      await replacement.app.close();
    }
    const draft = await system.control.saveDraft(admin, app.id, {
      definition: first.definition,
      capabilities: first.capabilities,
      canvas: first.canvas,
      title: "Third version",
      base_version: 2,
    });
    await system.control.publish(admin, app.id, draft.id, draft.revision);
    expect(
      (await system.control.lifecycle.get(admin, app.id)).availability,
    ).toEqual(current.availability);
    expect(
      (await system.control.lifecycle.get(admin, app.id, first.id))
        .availability,
    ).toEqual(scoped.availability);
  });

  it("pauses only new sessions, withdraws existing sessions and isolates app and pinned-version scopes", async () => {
    const { app, first, second } = await create();
    const other = await create();
    const firstBinding = await bind(app.id, first.id, "First version");
    const secondBinding = await bind(app.id, second.id, "Second version");
    const otherBinding = await bind(other.app.id, other.first.id, "Other app");
    const start = (binding: ChannelBinding, client_id: string) =>
      system.channels.startChat(admin, binding.id, client_id, "en");
    const old = await start(firstBinding, "existing");
    await change(app.id, "paused", 0, first.id);
    await expect(start(firstBinding, "new")).rejects.toMatchObject({
      code: "APP_PAUSED",
    });
    expect((await system.channels.chat(admin, old.id)).id).toBe(old.id);
    expect((await start(secondBinding, "second")).version_id).toBe(second.id);
    expect((await start(otherBinding, "other")).version_id).toBe(
      other.first.id,
    );
    await change(app.id, "paused", 0);
    await change(app.id, "active", 1, first.id);
    await expect(start(firstBinding, "app-paused")).rejects.toMatchObject({
      code: "APP_PAUSED",
    });
    await change(app.id, "active", 1);
    expect((await start(firstBinding, "resumed")).version_id).toBe(first.id);
    await change(app.id, "unpublished", 2, first.id);
    await expect(system.channels.chat(admin, old.id)).rejects.toMatchObject({
      code: "APP_UNPUBLISHED",
    });
    await expect(start(firstBinding, "existing")).rejects.toMatchObject({
      code: "APP_UNPUBLISHED",
    });
    await expect(start(firstBinding, "withdrawn")).rejects.toMatchObject({
      code: "APP_UNPUBLISHED",
    });
    expect((await start(secondBinding, "unaffected")).version_id).toBe(
      second.id,
    );
    await change(app.id, "active", 3, first.id);
    expect((await system.channels.chat(admin, old.id)).id).toBe(old.id);
    await change(app.id, "unpublished", 2);
    await expect(start(secondBinding, "app-withdrawn")).rejects.toMatchObject({
      code: "APP_UNPUBLISHED",
    });
    const draft = await system.control.saveDraft(admin, app.id, {
      definition: first.definition,
      capabilities: first.capabilities,
      canvas: first.canvas,
      title: "Available authoring",
      base_version: 2,
    });
    const simulation = await system.control.simulate(admin, app.id, draft);
    expect(simulation.mode).toBe("mock");
    expect(JSON.parse(simulation.view)).toHaveProperty("outcome.interaction");
  });

  it("enforces USSD admission before persistence and replay, while paused conversations continue", async () => {
    const { app, first } = await create();
    const binding = await system.ussd.bind(admin, app.id, {
      version_id: first.id,
      service_key: "73081",
      name: "Availability USSD",
    });
    const fields = {
      MOBILE_NUMBER: "24399903040",
      SESSION_ID: "existing",
      USSD_BODY: "",
      LANGUAGE: "ENG",
      SEQUENCE: "0",
      END_OF_SESSION: "FALSE",
      SERVICE_KEY: binding.service_key!,
    };
    const old = await system.ussd.process("default", fields);
    await change(app.id, "paused", 0);
    await expect(
      system.ussd.process("default", { ...fields, SESSION_ID: "new" }),
    ).rejects.toMatchObject({ code: 409 });
    expect(await system.ussd.process("default", fields)).toEqual(old);
    await change(app.id, "unpublished", 0, first.id);
    await expect(system.ussd.process("default", fields)).rejects.toMatchObject({
      code: 409,
    });
    await change(app.id, "active", 1, first.id);
    expect(await system.ussd.process("default", fields)).toEqual(old);
    const usage = await system.ussd.usage(admin, app.id);
    expect(usage.sessions).toBe("1");
  });
});

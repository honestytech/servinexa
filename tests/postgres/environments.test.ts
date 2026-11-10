import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applicationEnvironment,
  canonicalJson,
  parseJson,
  type ApplicationPromotion,
  type ControlIdentity,
  type StudioApplication,
} from "@servinexa/contracts";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { controlSystem } from "../control/support.js";

describe("isolated application environments on PostgreSQL", () => {
  let system: Awaited<ReturnType<typeof controlSystem>>, admin: ControlIdentity;
  const request = (
    path: string,
    payload?: object,
    actor: keyof typeof CONTROL_TOKENS = "admin",
    method?: "PATCH",
  ) =>
    system.app.inject({
      method: method ?? (payload ? "POST" : "GET"),
      url: "/control/api" + path,
      headers: { authorization: `Bearer ${CONTROL_TOKENS[actor]}` },
      ...(payload ? { payload } : {}),
    });
  const document = {
    definition: canonicalJson({
      schema_version: "1.1",
      id: "environment.intake",
      name: "Environment fixture",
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
  };
  const create = async (name = "Sandbox fixture") => {
    const app = await system.control.createApplication(admin, name, "");
    const draft = await system.control.saveDraft(admin, app.id, {
      ...document,
      title: "Tested draft",
      base_version: 0,
    });
    const version = await system.control.publish(
      admin,
      app.id,
      draft.id,
      draft.revision,
    );
    return { app, version };
  };
  beforeAll(async () => {
    system = await controlSystem();
    admin = await system.identity.verify(CONTROL_TOKENS.admin);
  });
  afterAll(async () => {
    await system.app.close();
    await system.pool.query(`DROP SCHEMA "${system.schema}" CASCADE`);
    await system.pool.end();
  });

  it("defaults new apps to no-document sandbox, preserves legacy production classification and forbids moving environments", async () => {
    const created = await request("/studio/apps", {
      name: "No-document sandbox",
      description: "",
    });
    expect(created.statusCode).toBe(201);
    const sandbox = created.json<StudioApplication>();
    expect(sandbox.environment).toBe("sandbox");
    const legacy = await system.control.createApplication(
      admin,
      "Legacy publication",
      "",
    );
    await system.control.workspace(admin, legacy.id, (workspace) => {
      delete workspace.app.environment;
    });
    expect(
      applicationEnvironment(
        await system.control.workspace(
          admin,
          legacy.id,
          (workspace) => workspace.app,
        ),
      ),
    ).toBe("production");
    const sandboxList = (
      await request("/studio/apps?environment=sandbox")
    ).json();
    expect(
      sandboxList.items.some((app: StudioApplication) => app.id === sandbox.id),
    ).toBe(true);
    expect(
      sandboxList.items.some((app: StudioApplication) => app.id === legacy.id),
    ).toBe(false);
    expect(
      (await request("/studio/apps?environment=production")).json().items,
    ).toContainEqual(expect.objectContaining({ id: legacy.id }));
    expect(
      (
        await request(
          `/studio/apps/${sandbox.id}`,
          {
            name: sandbox.name,
            description: "",
            status: "active",
            environment: "production",
          },
          "admin",
          "PATCH",
        )
      ).statusCode,
    ).toBe(422);
    expect((await request("/studio/apps?environment=invalid")).statusCode).toBe(
      422,
    );
    expect(
      (
        await request("/studio/apps?environment=sandbox", undefined, "outsider")
      ).json().items,
    ).toEqual([]);
    const draft = await system.control.saveDraft(admin, sandbox.id, {
      ...document,
      title: "No KYC required",
      base_version: 0,
    });
    expect((await system.control.simulate(admin, sandbox.id, draft)).mode).toBe(
      "mock",
    );
  });

  it("promotes exactly once under concurrent retries and copies no integrations, bindings, sessions or approvals", async () => {
    const { app, version } = await create(
      "a".repeat(104) + "\u{1f30d}".repeat(8),
    );
    const template = system.templates[0]!;
    const capability = (
      parseJson(template.capabilities) as {
        id: string;
        contract_version: string;
      }[]
    )[0]!;
    await system.control.integration(admin, app.id, {
      name: "Sandbox response",
      mode: "mock",
      capability: canonicalJson(capability),
      response:
        template.responses[`${capability.id}:${capability.contract_version}`]!,
      configuration: "{}",
    });
    await system.channels.bind(admin, app.id, {
      name: "Sandbox local fixture",
      channel: "web_chat",
      version_id: version.id,
    });
    await system.control.simulate(admin, app.id, document);
    const path = `/studio/apps/${app.id}/promotions`;
    const payload = {
      version_id: version.id,
      reason: "Synthetic approved release review",
    };
    const results = await Promise.all([
      request(path, payload),
      request(path, payload),
      request(path, payload),
    ]);
    expect(results.map((result) => result.statusCode)).toEqual([200, 200, 200]);
    const promotions = results.map((result) =>
      result.json<ApplicationPromotion>(),
    );
    expect(
      new Set(promotions.map((result) => result.application.id)).size,
    ).toBe(1);
    expect(promotions.filter((result) => result.created)).toHaveLength(1);
    const result = promotions[0]!;
    expect(result.application).toMatchObject({
      name: "a".repeat(104) + " (Production)",
      environment: "production",
      source_application_id: app.id,
      version: 0,
    });
    expect(result.application.id).not.toBe(app.id);
    await system.control.workspace(
      admin,
      result.application.id,
      (workspace) => {
        expect(workspace.drafts).toHaveLength(1);
        expect(workspace.drafts[0]).toMatchObject({
          definition: version.definition,
          capabilities: version.capabilities,
          canvas: version.canvas,
          status: "draft",
          base_version: 0,
          promoted_from: {
            application_id: app.id,
            version_id: version.id,
            fingerprint: version.fingerprint,
          },
        });
        expect(workspace.versions).toEqual([]);
        expect(workspace.integrations).toEqual([]);
        expect(workspace.bindings).toEqual([]);
        expect(workspace.simulations).toEqual([]);
        expect(workspace.audit).toHaveLength(1);
        expect(workspace.audit[0]).toMatchObject({
          action: "application.promoted",
          promotion: { reason: payload.reason },
        });
      },
    );
    await system.control.workspace(admin, app.id, (workspace) => {
      expect(workspace.app.environment).toBe("sandbox");
      expect(workspace.versions).toEqual([version]);
      expect(workspace.bindings).toHaveLength(1);
      expect(workspace.integrations).toHaveLength(1);
      expect(workspace.simulations).toHaveLength(1);
    });
  });

  it("retains production releases and work when promoting a later sandbox version", async () => {
    const { app, version } = await create();
    const first = await system.control.environments.promote(admin, app.id, {
      version_id: version.id,
      reason: "First release review",
    });
    const published = await system.control.publish(
      admin,
      first.application.id,
      first.draft.id,
      first.draft.revision,
    );
    expect(published.promoted_from?.version_id).toBe(version.id);
    const secondDraft = await system.control.saveDraft(admin, app.id, {
      ...document,
      title: "Next sandbox release",
      base_version: 1,
    });
    const secondVersion = await system.control.publish(
      admin,
      app.id,
      secondDraft.id,
      secondDraft.revision,
    );
    const next = await system.control.environments.promote(admin, app.id, {
      version_id: secondVersion.id,
      reason: "Next release review",
    });
    expect(next.application.id).toBe(first.application.id);
    expect(next.created).toBe(false);
    expect(next.draft.base_version).toBe(1);
    expect(next.draft.status).toBe("draft");
    await system.control.workspace(admin, next.application.id, (workspace) => {
      expect(workspace.versions).toEqual([published]);
      expect(workspace.drafts).toHaveLength(2);
      expect(
        workspace.drafts.find((draft) => draft.id === first.draft.id)?.status,
      ).toBe("published");
      expect(workspace.app.version).toBe(1);
    });
  });

  it("requires administrative ownership and an immutable sandbox publication", async () => {
    const { app, version } = await create();
    const path = `/studio/apps/${app.id}/promotions`;
    const payload = {
      version_id: version.id,
      reason: "Explicit release review",
    };
    for (const role of ["viewer", "editor", "operator"] as const)
      expect((await request(path, payload, role)).statusCode).toBe(403);
    expect((await request(path, payload, "outsider")).statusCode).toBe(404);
    for (const reason of ["", " ", CONTROL_TOKENS.admin])
      expect((await request(path, { ...payload, reason })).statusCode).toBe(
        422,
      );
    expect(
      (await request(path, { ...payload, version_id: "f".repeat(32) }))
        .statusCode,
    ).toBe(404);
    const production = await system.control.environments.promote(
      admin,
      app.id,
      payload,
    );
    expect(
      (
        await request(
          `/studio/apps/${production.application.id}/promotions`,
          payload,
        )
      ).json(),
    ).toMatchObject({ error: "ENVIRONMENT_MISMATCH" });
  });
});

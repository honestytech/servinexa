import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  canonicalJson,
  cloneJson,
  compileOpenApi,
  importOpenApiOperation,
  readOpenApi,
  digest,
  parseCapability,
  parseJson,
  type ExperienceDocument,
  type StudioDraft,
  type ConnectIntegration,
} from "@servinexa/contracts";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { controlSystem } from "../control/support.js";
import { poolFor } from "./support.js";
import { PostgresControlRepository } from "../../apps/api/src/infrastructure/control-repository.js";
import { createApp } from "../../apps/api/src/app.js";
import { mockContractMetadata } from "../../apps/api/src/infrastructure/mock-response-read-schema.js";
import { exactMockResponses } from "../../apps/api/src/application/channel-execution.js";

describe("authorized canonical control plane on actual PostgreSQL", () => {
  let s: Awaited<ReturnType<typeof controlSystem>>;
  beforeAll(async () => {
    s = await controlSystem();
    await s.app.ready();
  });
  afterAll(async () => {
    await s?.app.close();
    await s?.pool.end();
  });
  const request = (
    path: string,
    actor: keyof typeof CONTROL_TOKENS = "admin",
    payload?: unknown,
    method = payload === undefined ? "GET" : "POST",
  ) =>
    s.app.inject({
      method: method as "GET" | "POST" | "PUT" | "DELETE" | "PATCH",
      url: "/control/api" + path,
      headers: { authorization: "Bearer " + CONTROL_TOKENS[actor] },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const application = async () => {
    const response = await request("/studio/apps", "admin", {
      name: "Synthetic application",
      description: "",
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string }>().id;
  };
  const document = (index = 0): ExperienceDocument => {
    const { definition, capabilities, canvas } = s.templates[index]!;
    return { definition, capabilities, canvas: cloneJson(canvas) };
  };
  const draft = async (
    id: string,
    actor: keyof typeof CONTROL_TOKENS = "admin",
  ) => {
    const response = await request(`/studio/apps/${id}/drafts`, actor, {
      ...document(),
      title: "Synthetic draft",
      base_version: 0,
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<StudioDraft>();
  };
  const configure = async (id: string, index = 0) => {
    const template = s.templates[index]!,
      capabilities = parseJson(template.capabilities);
    if (!Array.isArray(capabilities)) throw new Error("Invalid fixture");
    for (const source of capabilities) {
      const cap = parseCapability(source);
      expect(
        (
          await request(`/connect/apps/${id}/integrations`, "editor", {
            name: "Synthetic mock",
            mode: "mock",
            capability: canonicalJson(cap),
            response: template.responses[cap.id + ":" + cap.contract_version],
            configuration: "{}",
          })
        ).statusCode,
      ).toBe(201);
    }
  };
  it("uses the same descending revision and ID order for displayed and executed mock responses", async () => {
    const app = await application();
    await configure(app);
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    const [original] = await s.repository.workspace(actor.tenant_id!, app,
      (workspace) => workspace.integrations);
    const capability = parseCapability(parseJson(original!.capability));
    const records: ConnectIntegration[] = [
      {...original!, id: "d".repeat(31) + "2", revision: original!.revision + 1,
        response: '{"status":"unknown"}'},
      {...original!, id: "d".repeat(31) + "1", revision: original!.revision + 1,
        response: '{"status":"available"}'},
    ];
    await s.repository.workspace(actor.tenant_id!, app, (workspace) => {
      workspace.integrations.unshift(...records);
    });
    const displayed = await request(`/connect/apps/${app}/mock-responses/${digest(capability)}`, "viewer");
    expect(displayed.statusCode, displayed.body).toBe(200);
    expect(displayed.json()).toEqual(records[0]);
    const expectedResponses = {
      [capability.id + ":" + capability.contract_version]: records[0]!.response,
    };
    const workspace = await s.repository.workspace(actor.tenant_id!, app, (value) => ({
      ids: value.integrations.map((integration) => integration.id),
      responses: exactMockResponses(value, document().capabilities),
    }));
    expect(workspace).toEqual({
      ids: [...records.map((record) => record.id), original!.id],
      responses: expectedResponses,
    });
    const simulation = await request(`/studio/apps/${app}/simulations`, "editor", document());
    expect(simulation.statusCode, simulation.body).toBe(201);
    expect(await s.repository.workspace(actor.tenant_id!, app, (value) =>
      value.simulations.find((record) => record.id === simulation.json().id)?.responses,
    )).toEqual(expectedResponses);
  });
  it("looks up exact latest mock contracts beyond 2000 newer records without workspace loads or edit locks", async () => {
    const app = await application(), other = await application();
    const cap = parseCapability({
      id: "mock.exact", contract_version: "1.0", description: "Lossless authored NUL \0",
      inputs: {type: "object", properties: {}, required: [], additionalProperties: false},
      outputs: {type: "object", properties: {counter: {type: "integer", minimum: 0, maximum: 999999999999999999999999n}, message: {type: "string", maxLength: 64}}, required: ["counter", "message"], additionalProperties: false},
      execution: {kind: "generic_operation", operation_id: "mock.exact", operation_version: "1.0"},
      policy: {effect: "read", risk: "R0", confirmation_required: false},
    });
    const response = '{"counter":900719925474099312345,"message":"owned\\u0000text"}';
    const configureMock = () => request(`/connect/apps/${app}/integrations`, "editor", {
      name: "Exact mock", mode: "mock", capability: canonicalJson(cap), response, configuration: "{}",
    });
    const first = await configureMock();
    expect(first.statusCode, first.body).toBe(201);
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    await expect(s.repository.workspace(actor.tenant_id!, app, (workspace) => {
      workspace.integrations[0]!.revision = 0;
    })).rejects.toThrow("Invalid mock integration revision");
    expect(await s.control.latestMockResponse(actor, app, digest(cap))).toEqual(first.json());
    const otherCap = parseCapability({...cap, description: "Different exact contract"});
    const history: ConnectIntegration[] = Array.from({length: 2005}, (_, index) => ({
      ...first.json<ConnectIntegration>(), id: (index + 1).toString(16).padStart(32, "0"),
      capability: canonicalJson(otherCap), revision: index + 2,
    }));
    const insert = async (records: ConnectIntegration[]) => {
      await s.pool.query(
        "INSERT INTO connect_integrations SELECT * FROM json_populate_recordset(NULL::connect_integrations,$1::json)",
        [JSON.stringify(records.map((record) => ({id: record.id, application_id: app, document: JSON.stringify(record)})))],
      );
      await s.pool.query(
        "INSERT INTO connect_mock_contracts SELECT * FROM json_populate_recordset(NULL::connect_mock_contracts,$1::json)",
        [JSON.stringify(records.map((record) => mockContractMetadata(app, record)))],
      );
    };
    await insert(history);
    const old = await request(`/connect/apps/${app}/mock-responses/${digest(cap)}`, "viewer");
    expect(old.statusCode, old.body).toBe(200);
    expect(old.json()).toEqual(first.json());
    const latest = await configureMock();
    expect(latest.statusCode, latest.body).toBe(201);
    const current = latest.json<ConnectIntegration>();
    const lookup = (target: string, fingerprint = digest(cap), actor: keyof typeof CONTROL_TOKENS = "viewer") =>
      request(`/connect/apps/${target}/mock-responses/${fingerprint}`, actor);
    expect((await lookup(app)).json()).toEqual(current);
    const ties = ["e".repeat(31) + "1", "e".repeat(31) + "2"].map((id) => ({
      ...current, id, revision: current.revision + 1,
    }));
    await insert(ties);
    const workspace = vi.spyOn(s.repository, "workspace").mockRejectedValue(new Error("Lookup must remain indexed"));
    const lock = await s.pool.connect();
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT id FROM studio_applications WHERE id=$1 FOR UPDATE", [app]);
      const saved = await lookup(app);
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.json()).toEqual(ties[1]);
      expect(saved.json().response).toBe(response);
      expect((await lookup(app, digest({...cap, description: "Unsaved contract"}))).json()).toBeNull();
      expect((await lookup(other)).json()).toBeNull();
      expect((await lookup(app, digest(cap), "outsider")).statusCode).toBe(404);
      expect((await lookup(app, digest(cap), "operator")).statusCode).toBe(403);
      expect((await lookup(app, "invalid")).statusCode).toBe(422);
      expect(workspace).not.toHaveBeenCalled();
    } finally {
      await lock.query("ROLLBACK");
      lock.release();
      workspace.mockRestore();
    }
    await s.pool.query("ANALYZE connect_mock_contracts");
    const plan = await s.pool.query(
      `EXPLAIN (COSTS OFF) SELECT i.document FROM connect_mock_contracts m
       JOIN connect_integrations i ON i.id=m.integration_id AND i.application_id=m.application_id
       WHERE m.application_id=$1 AND m.capability_digest=$2
       ORDER BY m.revision DESC,m.integration_id DESC LIMIT 1`, [app, digest(cap)],
    );
    expect(JSON.stringify(plan.rows)).toContain("connect_mock_contract_latest");
  });
  it("resolves bounded integration references without loading or locking a workspace and preserves tenant/app scope", async () => {
    const app = await application(), other = await application();
    await configure(app);
    const list = await request(`/connect/apps/${app}/integrations`);
    const integration = list.json().items[0];
    expect(integration).toBeDefined();
    const path = `/connect/apps/${app}/integrations/resolve?ids=${integration.id}`;
    const workspace = vi.spyOn(s.repository, "workspace").mockRejectedValue(
      new Error("Reference lookup must not load a workspace"),
    );
    const lock = await s.pool.connect();
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT id FROM studio_applications WHERE id=$1 FOR UPDATE", [app]);
      const resolved = await request(path, "viewer");
      expect(resolved.statusCode, resolved.body).toBe(200);
      expect(resolved.json()).toEqual({ items: [{
        id: integration.id,
        mode: integration.mode,
        capability: integration.capability,
      }] });
      expect((await request(path, "outsider")).statusCode).toBe(404);
      expect((await request(path, "operator")).statusCode).toBe(403);
      const otherApp = await request(`/connect/apps/${other}/integrations/resolve?ids=${integration.id}`);
      expect(otherApp.statusCode).toBe(200);
      expect(otherApp.json()).toEqual({ items: [] });
      expect((await request(`/connect/apps/${app}/integrations/resolve?ids=invalid`)).statusCode).toBe(422);
      expect((await request(`/connect/apps/${app}/integrations/resolve?ids=${Array(65).fill(integration.id).join(",")}`)).statusCode).toBe(422);
      expect(workspace).not.toHaveBeenCalled();
    } finally {
      await lock.query("ROLLBACK");
      lock.release();
      workspace.mockRestore();
    }
  });
  it("reads bounded, ordered collection pages without workspace loads or application edit locks", async () => {
    const app = await application(), other = await application();
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    await configure(app);
    for (let version = 0; version < 51; version++) {
      const saved = await s.control.saveDraft(actor, app, {
        ...document(), title: "Retained menu", base_version: version,
      });
      await s.control.publish(actor, app, saved.id, saved.revision);
    }
    const workspace = vi.spyOn(s.repository, "workspace").mockRejectedValue(
      new Error("Collection reads must not load or lock the workspace"),
    );
    const lock = await s.pool.connect();
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT id FROM studio_applications WHERE id=$1 FOR UPDATE", [app]);
      const first = await request(`/studio/apps/${app}/versions`);
      expect(first.statusCode, first.body).toBe(200);
      expect(first.json().items.map((version: {version: number}) => version.version))
        .toEqual(Array.from({length: 50}, (_, index) => 51 - index));
      const last = await request(`/studio/apps/${app}/versions?offset=50&limit=50`, "viewer");
      expect(last.statusCode, last.body).toBe(200);
      expect(last.json()).toMatchObject({total: 51, offset: 50, limit: 50, items: [{version: 1}]});
      expect((await request(`/studio/apps/${app}/versions`, "outsider")).statusCode).toBe(404);
      expect((await request(`/studio/apps/${app}/versions`, "operator")).statusCode).toBe(403);
      expect((await request(`/studio/apps/${other}/versions`)).json()).toMatchObject({total: 0, items: []});
      for (const [module, kind] of [["studio", "drafts"], ["studio", "audit"],
        ["connect", "integrations"], ["connect", "bindings"]]) {
        const response = await request(`/${module}/apps/${app}/${kind}?limit=1`);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json().items.length).toBeLessThanOrEqual(1);
      }
      expect(workspace).not.toHaveBeenCalled();
    } finally {
      await lock.query("ROLLBACK");
      lock.release();
      workspace.mockRestore();
    }
  });
  it("orders binding pages by publication rather than random resource IDs", async () => {
    const app = await application();
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    await configure(app);
    const versions: {id: string}[] = [];
    for (let base = 0; base < 2; base++) {
      const saved = await s.control.saveDraft(actor, app, {...document(), title: "Ordered menu", base_version: base});
      versions.push(await s.control.publish(actor, app, saved.id, saved.revision));
    }
    const privacyDigest = (await s.pool.query(
      "SELECT document,encode(sha256(convert_to(document::jsonb->>'definition','UTF8')),'hex') digest FROM studio_versions WHERE id=$1",
      [versions[0]!.id],
    )).rows[0];
    expect(privacyDigest.digest).toBe(digest(parseJson(JSON.parse(privacyDigest.document).definition)));
    for (const [index, channel] of ["ussd", "web_chat"].entries()) {
      for (let version = 0; version < 2; version++) {
        const id = (version === 0 ? "f" : "0").repeat(30) + String(index + 1).padStart(2, "0");
        await s.pool.query(
          "INSERT INTO connect_bindings(id,application_id,tenant_id,version_id,document) VALUES($1,$2,'default',$3,$4)",
          [id, app, versions[version]!.id, JSON.stringify({
            id, name: "Ordered binding", channel, enabled: false, version_id: versions[version]!.id,
          })],
        );
      }
    }
    const response = await request(`/connect/apps/${app}/bindings`, "viewer");
    expect(response.statusCode, response.body).toBe(200);
    const items = response.json().items as {channel: string; version_id: string}[];
    for (const channel of ["ussd", "web_chat"])
      expect(items.find(item => item.channel === channel)!.version_id).toBe(versions[1]!.id);
    expect((await request(`/connect/apps/${app}/bindings?limit=2`)).json().items)
      .toHaveLength(2);
    const older = (await request(`/connect/apps/${app}/bindings?offset=2&limit=2`)).json();
    expect(older).toMatchObject({total: 4, items: [
      {version_id: versions[0]!.id}, {version_id: versions[0]!.id},
    ]});
    const firstPage = (await request(`/connect/apps/${app}/bindings?limit=2`)).json();
    expect(typeof firstPage.next_cursor).toBe("string");
    const cursorPage = (await request(`/connect/apps/${app}/bindings?offset=2&limit=2&cursor=${firstPage.next_cursor}`)).json();
    expect(cursorPage.items).toEqual(older.items);
    expect((await request(`/connect/apps/${app}/bindings?cursor=invalid`)).statusCode).toBe(422);
    const summaries = (await request(`/studio/apps/${app}/versions?summary=true`)).json();
    expect(summaries.items).toEqual([
      {id: versions[1]!.id, version: 2}, {id: versions[0]!.id, version: 1},
    ]);
    expect(JSON.stringify(summaries)).not.toContain("definition");
    const updated = "f".repeat(30) + "02";
    await s.pool.query(
      "UPDATE connect_bindings SET document=jsonb_set(document::jsonb,'{version_id}',to_jsonb($2::text))::text WHERE id=$1",
      [updated, versions[1]!.id],
    );
    expect((await request(`/connect/apps/${app}/bindings?limit=2`)).json().items[0])
      .toMatchObject({id: updated, channel: "web_chat", version_id: versions[1]!.id});
    expect((await s.pool.query("SELECT version_id FROM connect_bindings WHERE id=$1", [updated])).rows[0])
      .toEqual({version_id: versions[0]!.id});
    const unversioned = ["1".repeat(32), "2".repeat(32), "3".repeat(32)];
    for (const id of unversioned) await s.pool.query(
      "INSERT INTO connect_bindings(id,application_id,tenant_id,document) VALUES($1,$2,'default',$3)",
      [id, app, JSON.stringify({id, name: "Unversioned binding", channel: "ussd", enabled: false})],
    );
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let offset = 0; offset < 7; offset += 2) {
      const page = (await request(`/connect/apps/${app}/bindings?limit=2&offset=${offset}` +
        (cursor ? `&cursor=${cursor}` : ""))).json();
      expect(page.total).toBe(7);
      seen.push(...page.items.map((item: {id: string}) => item.id));
      cursor = page.next_cursor;
    }
    expect(new Set(seen).size).toBe(7);
    expect(seen.slice(-3)).toEqual([...unversioned].reverse());
  });
  it("persists imported public API evidence through the authenticated draft lifecycle without configuring or executing a provider", async () => {
    const id = await application();
    const specification = readOpenApi(
      JSON.stringify({
        openapi: "3.1.0",
        info: { title: "Synthetic public API", version: "1" },
        servers: [{ url: "https://provider.test/v1" }],
        paths: {
          "/status": {
            get: {
              operationId: "ownedStatus",
              responses: {
                "200": {
                  description: "Synthetic status",
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        properties: { status: { type: "string" } },
                        required: ["status"],
                        additionalProperties: false,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
    );
    const imported = compileOpenApi(
      specification,
      specification.operations[0]!,
    );
    const source = importOpenApiOperation(
      document(),
      imported.capability,
      imported.connection,
    );
    const response = await request(`/studio/apps/${id}/drafts`, "editor", {
      ...source,
      api_connections: { [imported.connection.capabilityKey]: "a".repeat(32) },
      title: "Imported API",
      base_version: 0,
    });
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json<StudioDraft>().api_imports).toEqual(
      source.api_imports,
    );
    expect(response.json<StudioDraft>().api_connections).toEqual({
      [imported.connection.capabilityKey]: "a".repeat(32),
    });
    const reload = await request(`/studio/apps/${id}/drafts`);
    expect(reload.statusCode).toBe(200);
    expect(
      reload.json<{ items: StudioDraft[] }>().items[0]?.api_imports,
    ).toEqual(source.api_imports);
    expect(
      reload.json<{ items: StudioDraft[] }>().items[0]?.api_connections,
    ).toEqual({
      [imported.connection.capabilityKey]: "a".repeat(32),
    });
    const mismatch = {
      ...source,
      api_imports: {
        [imported.connection.capabilityKey]: {
          ...imported.connection.openapi,
          operation: "POST /wrong",
        },
      },
    };
    expect(
      (await request(`/studio/apps/${id}/validate`, "editor", mismatch))
        .statusCode,
    ).toBe(422);
  });
  it("denies missing authentication and never exposes raw Runtime", async () => {
    expect(
      (await s.app.inject({ url: "/control/api/studio/apps" })).statusCode,
    ).toBe(401);
    expect(
      (await s.app.inject({ url: "/runtime/conversations" })).statusCode,
    ).toBe(404);
    expect(
      (await s.app.inject({ url: "/control/api/auth/config" })).json(),
    ).toEqual({
      configured: false,
      development: true,
      production_allowed: false,
    });
  });
  it("reports unavailable USSD usage without bypassing application authorization", async () => {
    const id = await application();
    const disabled = createApp(s.control);
    const usage = (app: string, token?: string) =>
      disabled.inject({
        url: `/control/api/studio/apps/${app}/usage`,
        ...(token ? { headers: { authorization: "Bearer " + token } } : {}),
      });
    try {
      expect((await usage(id)).statusCode).toBe(401);
      for (const token of [CONTROL_TOKENS.admin, CONTROL_TOKENS.viewer]) {
        const response = await usage(id, token);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ configured: false });
        expect(response.headers["cache-control"]).toBe("no-store");
      }
      expect((await usage(id, CONTROL_TOKENS.outsider)).statusCode).toBe(404);
      expect(
        (await usage("0".repeat(32), CONTROL_TOKENS.admin)).statusCode,
      ).toBe(404);
      const enabled = await request(`/studio/apps/${id}/usage`);
      expect(enabled.statusCode).toBe(200);
      expect(enabled.json()).toMatchObject({
        requests: "0",
        sessions: "0",
        billing_enabled: false,
      });
    } finally {
      await disabled.close();
    }
  });
  it("preserves Python role and conflict semantics without copying legacy documents", async () => {
    const oracle = JSON.parse(
      execFileSync(".venv/bin/python", ["-m", "tests.control.reference"], {
        encoding: "utf8",
      }),
    ) as Record<string, number>;
    const id = await application(),
      saved = await draft(id);
    const statuses = {
      unauthenticated: (await s.app.inject({ url: "/control/api/studio/apps" }))
        .statusCode,
      viewer_create: (
        await request("/studio/apps", "viewer", {
          name: "Denied",
          description: "",
        })
      ).statusCode,
      editor_publish: (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}/publish`,
          "editor",
          { revision: 1 },
        )
      ).statusCode,
      draft_saved: 201,
      published: (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}/publish`,
          "admin",
          { revision: 1 },
        )
      ).statusCode,
      published_delete: (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}`,
          "editor",
          undefined,
          "DELETE",
        )
      ).statusCode,
    };
    expect(statuses).toEqual(oracle);
  });
  it.each(["viewer", "editor", "operator"] as const)(
    "only publishers create applications: %s",
    async (actor) => {
      expect(
        (
          await request("/studio/apps", actor, {
            name: "Forbidden",
            description: "",
          })
        ).statusCode,
      ).toBe(403);
    },
  );
  it("isolates tenant resources and operator grants", async () => {
    const id = await application();
    expect((await request(`/studio/apps/${id}`, "outsider")).statusCode).toBe(
      404,
    );
    expect((await request(`/studio/apps/${id}`, "operator")).statusCode).toBe(
      403,
    );
    expect((await request("/platform/tenants", "admin")).statusCode).toBe(403);
    expect((await request("/platform/tenants", "operator")).statusCode).toBe(
      200,
    );
  });
  it("new local tenants have a draft onboarding gate, not implicit legacy approval", async () => {
    const response = await request("/platform/tenants", "operator", {
      name: "Synthetic tenant",
    });
    expect(response.statusCode).toBe(201);
    const id = response.json<{ id: string }>().id;
    expect(
      (
        await s.pool.query(
          "SELECT status FROM customer_onboarding WHERE customer_id=$1",
          [id],
        )
      ).rows[0],
    ).toEqual({ status: "draft" });
  });
  it("rejects coercion, extra fields, bad metadata and executable references", async () => {
    const id = await application();
    for (const payload of [
      { ...document(), title: "Invalid", base_version: "0" },
      { ...document(), title: "Invalid", base_version: 0, tenant_id: "other" },
      {
        ...document(),
        title: "Invalid",
        base_version: 0,
        canvas: { names: {}, positions: { absent: { x: 0, y: 0 } } },
      },
      {
        ...document(),
        title: "Invalid",
        base_version: 0,
        definition: document().definition.replace(
          '"next":"lookup"',
          '"next":"missing"',
        ),
      },
    ])
      expect(
        (await request(`/studio/apps/${id}/drafts`, "editor", payload))
          .statusCode,
      ).toBe(422);
  });
  it("preserves lossless numeric categories and excludes canvas from fingerprints", async () => {
    const id = await application(),
      source = document(),
      value = parseJson(source.definition) as Record<string, unknown>;
    const withNumeric = {
      ...value,
      variables: {
        ...(value.variables as object),
        exact: {
          type: "integer",
          default: 9007199254740993n,
          minimum: 0,
          maximum: 9007199254740993n,
          sensitivity: "public",
          persistence: "conversation",
        },
      },
    };
    source.definition = canonicalJson(withNumeric, false);
    const first = await request(
      `/studio/apps/${id}/validate`,
      "viewer",
      source,
    );
    source.canvas.positions.identifier = { x: 123.5, y: -42 };
    const second = await request(
      `/studio/apps/${id}/validate`,
      "viewer",
      source,
    );
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual(second.json());
    const saved = (
      await request(`/studio/apps/${id}/drafts`, "editor", {
        ...source,
        title: "Exact",
        base_version: 0,
      })
    ).json<StudioDraft>();
    expect(saved.definition).toContain("9007199254740993");
  });
  it("checks draft revisions, audits deletion and preserves immutable publication", async () => {
    const id = await application(),
      saved = await draft(id);
    const update = {
      ...document(),
      title: "Changed",
      base_version: 0,
      revision: 1,
    };
    expect(
      (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}`,
          "editor",
          update,
          "PUT",
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}`,
          "editor",
          update,
          "PUT",
        )
      ).statusCode,
    ).toBe(409);
    const published = await request(
      `/studio/apps/${id}/drafts/${saved.id}/publish`,
      "admin",
      { revision: 2 },
    );
    expect(published.statusCode).toBe(200);
    expect(
      (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}/publish`,
          "admin",
          { revision: 2 },
        )
      ).json(),
    ).toEqual(published.json());
    await expect(
      s.pool.query(
        "UPDATE studio_versions SET document='{}' WHERE application_id=$1",
        [id],
      ),
    ).rejects.toThrow("immutable");
    await expect(
      s.pool.query("DELETE FROM studio_audit WHERE application_id=$1", [id]),
    ).rejects.toThrow("immutable");
    expect(
      (
        await request(
          `/studio/apps/${id}/drafts/${saved.id}`,
          "editor",
          undefined,
          "DELETE",
        )
      ).statusCode,
    ).toBe(409);
    const other = (
      await request(`/studio/apps/${id}/drafts`, "editor", {
        ...document(),
        title: "Delete",
        base_version: 1,
      })
    ).json<StudioDraft>();
    expect(
      (
        await request(
          `/studio/apps/${id}/drafts/${other.id}`,
          "editor",
          undefined,
          "DELETE",
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await request(`/studio/apps/${id}/audit`))
        .json<{ items: { action: string }[] }>()
        .items.some((item) => item.action === "draft.deleted"),
    ).toBe(true);
  });
  it("serializes independent PostgreSQL publication connections", async () => {
    const id = await application(),
      a = await draft(id),
      b = await draft(id),
      secondPool = poolFor(s.schema);
    const secondRepository = new PostgresControlRepository(secondPool);
    try {
      const actor = await s.identity.verify(CONTROL_TOKENS.admin);
      const competing = new (
        s.control
          .constructor as typeof import("../../apps/api/src/application/control-plane.js").ControlPlane
      )({ ...s.control.options, repository: secondRepository });
      const results = await Promise.allSettled([
        s.control.publish(actor, id, a.id, 1),
        competing.publish(actor, id, b.id, 1),
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        (
          await s.pool.query(
            "SELECT version FROM studio_versions WHERE application_id=$1",
            [id],
          )
        ).rows,
      ).toEqual([{ version: 1 }]);
    } finally {
      await secondPool.end();
    }
  });
  it("admits exactly one first draft across independent connections", async () => {
    const id = await application(),
      secondPool = poolFor(s.schema);
    const secondRepository = new PostgresControlRepository(secondPool);
    try {
      const actor = await s.identity.verify(CONTROL_TOKENS.admin);
      const competing = new (
        s.control
          .constructor as typeof import("../../apps/api/src/application/control-plane.js").ControlPlane
      )({ ...s.control.options, repository: secondRepository });
      const first = { ...document(), base_version: 0, first_draft: true };
      const results = await Promise.allSettled([
        s.control.saveDraft(actor, id, { ...first, title: "Tab A" }),
        competing.saveDraft(actor, id, { ...first, title: "Tab B" }),
      ]);
      expect(
        results.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        results.find((result) => result.status === "rejected"),
      ).toMatchObject({ reason: { status: 409, code: "FIRST_DRAFT_CONFLICT" } });
      expect(
        (
          await s.pool.query(
            "SELECT count(*)::int AS n FROM studio_drafts WHERE application_id=$1",
            [id],
          )
        ).rows,
      ).toEqual([{ n: 1 }]);
      // Ordinary saves keep their existing semantics; the flag is strictly boolean.
      expect(
        (
          await request(`/studio/apps/${id}/drafts`, "editor", {
            ...document(),
            title: "Ordinary",
            base_version: 0,
          })
        ).statusCode,
      ).toBe(201);
      expect(
        (
          await request(`/studio/apps/${id}/drafts`, "editor", {
            ...document(),
            title: "Coerced",
            base_version: 0,
            first_draft: "true",
          })
        ).statusCode,
      ).toBe(422);
      // Deleting every draft does not reopen the first-draft claim.
      for (const row of (
        await s.pool.query(
          "SELECT id FROM studio_drafts WHERE application_id=$1",
          [id],
        )
      ).rows as { id: string }[])
        expect(
          (
            await request(
              `/studio/apps/${id}/drafts/${row.id}`,
              "editor",
              undefined,
              "DELETE",
            )
          ).statusCode,
        ).toBe(200);
      await expect(
        s.control.saveDraft(actor, id, { ...first, title: "Delayed" }),
      ).rejects.toMatchObject({ status: 409, code: "FIRST_DRAFT_CONFLICT" });
    } finally {
      await secondPool.end();
    }
  });
  it("rolls back state and audit together on transaction failure", async () => {
    const id = await application();
    await expect(
      s.repository.workspace("default", id, (workspace) => {
        workspace.app.name = "Should roll back";
        workspace.audit.push(
          s.control.audit(
            {
              actor_id: "admin",
              tenant_id: "default",
              role: "admin",
              development: true,
              production_allowed: false,
            },
            "failed",
            id,
          ),
        );
        throw new Error("Injected rollback");
      }),
    ).rejects.toThrow("Injected rollback");
    expect(
      (await request(`/studio/apps/${id}`)).json<{ name: string }>().name,
    ).toBe("Synthetic application");
    expect(
      (await request(`/studio/apps/${id}/audit`))
        .json<{ items: { action: string }[] }>()
        .items.some((item) => item.action === "failed"),
    ).toBe(false);
  });
  it("runs the complete durable mock slice and restores it without replaying", async () => {
    const id = await application();
    await configure(id);
    const started = (
      await request(`/studio/apps/${id}/simulations`, "editor", document())
    ).json<{ id: string; view: string }>();
    const view = parseJson(started.view) as { revision: number };
    const input = {
      event: '{"type":"value","value":"synthetic"}',
      revision: view.revision,
      turn_id: "1".repeat(32),
    };
    expect(
      (
        await request(
          `/studio/apps/${id}/simulations/${started.id}/input`,
          "editor",
          input,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await request(
          `/studio/apps/${id}/simulations/${started.id}/input`,
          "editor",
          input,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await request(
          `/studio/apps/${id}/simulations/${started.id}`,
          "colleague",
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request(
          `/studio/apps/${id}/simulations/${started.id}`,
          "outsider",
        )
      ).statusCode,
    ).toBe(404);
    const executed = await request(
      `/studio/apps/${id}/simulations/${started.id}/execute`,
      "editor",
      {},
    );
    expect(executed.statusCode).toBe(200);
    expect(executed.json<{ view: string }>().view).toContain(
      '"status":"available"',
    );
    expect(
      (
        await request(
          `/studio/apps/${id}/simulations/${started.id}/execute`,
          "editor",
          {},
        )
      ).json(),
    ).toEqual(executed.json());
    const otherPool = poolFor(s.schema);
    try {
      const restored = new PostgresControlRepository(otherPool);
      const actor = await s.identity.verify(CONTROL_TOKENS.editor);
      const record = await restored.workspace("default", id, (workspace) =>
        workspace.simulations.find((item) => item.id === started.id)!,
      );
      expect(
        (await s.control.options.runtime.run(actor, record, "get")).view,
      ).toBe(executed.json<{ view: string }>().view);
    } finally {
      await otherPool.end();
    }
    expect(
      (
        await s.pool.query(
          "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
          [started.id],
        )
      ).rows,
    ).toEqual([{ attempts: 1 }]);
  });
  it("requires actor/input-bound confirmation and preserves fresh evidence renewal", async () => {
    const id = await application();
    await configure(id, 1);
    let response = (
      await request(`/studio/apps/${id}/simulations`, "editor", document(1))
    ).json<{ id: string; view: string }>();
    for (const value of ["synthetic", "Synthetic request description"]) {
      const view = parseJson(response.view) as { revision: number };
      response = (
        await request(
          `/studio/apps/${id}/simulations/${response.id}/input`,
          "editor",
          {
            event: canonicalJson({ type: "value", value }),
            revision: view.revision,
            turn_id: s.control.options.newId(),
          },
        )
      ).json();
    }
    const path = `/studio/apps/${id}/simulations/${response.id}`;
    expect((await request(path + "/execute", "editor", {})).statusCode).toBe(
      409,
    );
    expect(
      (await request(path + "/confirm", "editor", { confirmed: true }))
        .statusCode,
    ).toBe(422);
    expect(
      (
        await request(path + "/confirm", "editor", {
          input_digest: "0".repeat(64),
        })
      ).statusCode,
    ).toBe(409);
    const view = parseJson(response.view) as {
      outcome: { state: { pending: { request: { input_digest: string } } } };
    };
    const evidence = {
      input_digest: view.outcome.state.pending.request.input_digest,
    };
    expect(
      (await request(path + "/confirm", "colleague", evidence)).statusCode,
    ).toBe(404);
    expect(
      (await request(path + "/confirm", "editor", evidence)).statusCode,
    ).toBe(200);
    expect(
      (await request(path + "/confirm", "editor", evidence)).statusCode,
    ).toBe(200);
    const confirmations = await s.pool.query(
      "SELECT id, consumed_at FROM runtime_confirmations WHERE invocation_id IN (SELECT id FROM runtime_invocations WHERE conversation_id=$1)",
      [response.id],
    );
    expect(confirmations.rows).toHaveLength(2);
    expect(new Set(confirmations.rows.map((row) => row.id)).size).toBe(2);
    expect(confirmations.rows.every((row) => row.consumed_at !== null)).toBe(
      true,
    );
    const result = await request(path + "/execute", "editor", {});
    expect(result.statusCode).toBe(200);
    expect(result.json<{ view: string }>().view).toContain(
      "mock-reference-001",
    );
  });
  it("rejects unconfigured mocks, typed output violations, secrets and caller approvals", async () => {
    const id = await application(),
      cap = (parseJson(document().capabilities) as unknown[])[0];
    expect(
      (await request(`/studio/apps/${id}/simulations`, "editor", document()))
        .statusCode,
    ).toBe(409);
    for (const payload of [
      {
        name: "Mock",
        mode: "mock",
        capability: canonicalJson(cap),
        response: '{"status":1}',
        configuration: "{}",
      },
      {
        name: "Mock",
        mode: "mock",
        capability: canonicalJson(cap),
        response: '{"status":"available"}',
        configuration: "{}",
        approved: true,
      },
      {
        name: CONTROL_TOKENS.admin,
        mode: "mock",
        capability: canonicalJson(cap),
        response: '{"status":"available"}',
        configuration: "{}",
      },
    ])
      expect(
        (await request(`/connect/apps/${id}/integrations`, "editor", payload))
          .statusCode,
      ).toBe(422);
    const secret = document();
    secret.definition = secret.definition.replace(
      "Enter a synthetic identifier.",
      CONTROL_TOKENS.admin,
    );
    const denied = await request(
      `/studio/apps/${id}/validate`,
      "editor",
      secret,
    );
    expect(denied.statusCode).toBe(422);
    expect(denied.body).not.toContain(CONTROL_TOKENS.admin);
  });
  it("stores safe HTTP configuration without approvals, secret resolution or activation", async () => {
    const id = await application(),
      cap = parseCapability(
        (parseJson(document().capabilities) as unknown[])[0],
      );
    const configuration = {
      openapi: openApiEvidence(cap),
      success_statuses: [200],
      connector: { base_url: "https://example.com", auth_type: "none" },
      egress: { origin: "https://example.com", addresses: ["93.184.216.34"] },
      success_contract: "Synthetic provider contract",
      query_parameters: { identifier: "identifier" },
      output_parameters: { status: "/status" },
    };
    const configured = await request(
      `/connect/apps/${id}/integrations`,
      "editor",
      {
        name: "Disabled HTTP",
        mode: "http",
        capability: canonicalJson(cap),
        response: "{}",
        configuration: canonicalJson(configuration, false),
      },
    );
    expect(configured.statusCode).toBe(201);
    expect(configured.json()).toMatchObject({
      approved: false,
      execution_enabled: false,
    });
    expect(
      (
        await request(
          `/connect/apps/${id}/integrations/${configured.json<{ id: string }>().id}/test`,
          "editor",
          document(),
        )
      ).statusCode,
    ).toBe(503);
    const credential = await request(
      `/connect/apps/${id}/integrations`,
      "editor",
      {
        name: "Credential in static header",
        mode: "http",
        capability: canonicalJson(cap),
        response: "{}",
        configuration: canonicalJson(
          {
            ...configuration,
            connector: {
              ...configuration.connector,
              headers: { "X-Description": CONTROL_TOKENS.admin },
            },
          },
          false,
        ),
      },
    );
    expect(credential.statusCode).toBe(422);
    expect(credential.body).not.toContain(CONTROL_TOKENS.admin);
    expect(
      (await request(`/connect/apps/${id}/integrations`)).body,
    ).not.toContain(CONTROL_TOKENS.admin);
    const referenced = await request(
      `/connect/apps/${id}/integrations`,
      "editor",
      {
        name: "Disabled referenced credentials",
        mode: "http",
        capability: canonicalJson(cap),
        response: "{}",
        configuration: canonicalJson(
          {
            ...configuration,
            openapi: openApiEvidence(cap, { auth_type: "bearer" }),
            connector: {
              ...configuration.connector,
              auth_type: "bearer",
              auth_secret: "CONNECTOR_SYNTHETIC",
            },
          },
          false,
        ),
      },
    );
    expect(referenced.statusCode, referenced.body).toBe(201);
    expect(referenced.json()).toMatchObject({
      approved: false,
      execution_enabled: false,
    });
    for (const egress of [
      {
        origin: "http://127.0.0.1",
        addresses: ["127.0.0.1"],
        local_fixture: true,
      },
      { origin: "https://example.com", addresses: ["169.254.169.254"] },
      { origin: "https://example.com", addresses: ["10.0.0.1"] },
    ])
      expect(
        (
          await request(`/connect/apps/${id}/integrations`, "editor", {
            name: "Unsafe",
            mode: "http",
            capability: canonicalJson(cap),
            response: "{}",
            configuration: canonicalJson({ ...configuration, egress }, false),
          })
        ).statusCode,
      ).toBe(422);
    expect(digest(cap)).toHaveLength(64);
  });
  it("creates inert channel bindings and bounded pages without transports", async () => {
    const id = await application();
    expect(
      (
        await request(`/connect/apps/${id}/bindings`, "editor", {
          name: "Local binding",
          channel: "ussd",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request(`/connect/apps/${id}/bindings`, "admin", {
          name: "Local binding",
          channel: "ussd",
        })
      ).json(),
    ).toMatchObject({ enabled: false });
    expect(
      (await request("/studio/apps?limit=1")).json<{ items: unknown[] }>()
        .items,
    ).toHaveLength(1);
    expect((await request("/studio/apps?limit=101")).statusCode).toBe(422);
    expect((await request("/studio/apps?sort=unsafe")).statusCode).toBe(422);
  });
});
import { openApiEvidence } from "../fixtures/openapi.js";

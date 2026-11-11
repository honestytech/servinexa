import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  canonicalJson,
  DEFAULT_SANDBOX_LIMITS,
  parseJson,
  type ControlIdentity,
  type SandboxLimits,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { PostgresControlRepository } from "../../apps/api/src/infrastructure/control-repository.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { controlSystem } from "../control/support.js";
import { ApplicationOffboarding } from "../../apps/api/src/infrastructure/application-offboarding.js";

describe("server-enforced workspace Sandbox budgets", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let admin: ControlIdentity;
  let now: number;
  const portals: ReturnType<typeof createApp>[] = [];
  const document = {
    definition: canonicalJson({
      schema_version: "1.1",
      id: "sandbox.budget",
      name: "Budget fixture",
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
  const limited = (changes: Partial<SandboxLimits> = {}) => {
    const repository = new PostgresControlRepository(fixture.pool, {
      limits: { ...DEFAULT_SANDBOX_LIMITS, ...changes },
      clock: () => now,
    });
    const control = new ControlPlane({
      ...fixture.control.options,
      repository,
      clock: () => now,
    });
    const app = createApp(control);
    portals.push(app);
    return { repository, control, app };
  };
  beforeEach(async () => {
    fixture = await controlSystem();
    admin = await fixture.identity.verify(CONTROL_TOKENS.admin);
    now = Math.floor(Date.now() / 86400000) * 86400 + 30;
  });
  afterEach(async () => {
    await Promise.all(portals.splice(0).map((app) => app.close()));
    await fixture.app.close();
    await fixture.pool.query(`DROP SCHEMA "${fixture.schema}" CASCADE`);
    await fixture.pool.end();
  });

  it("allows bounded terminal exit metadata at the storage limit without freeing app quotas or blocking retained reads", async () => {
    const initial = limited();
    const app = await initial.control.createApplication(
      admin,
      "At-capacity exit",
      "",
    );
    const usage = (await initial.repository.sandboxUsage("default"))!;
    const capped = limited({ storage_bytes: usage.storage_bytes });
    const exit = new ApplicationOffboarding(
      fixture.pool,
      capped.control,
      () => now,
      async () => {},
    );
    const result = await exit.offboard(admin, app.id, {
      confirmation_name: app.name,
      reason: "Synthetic exit at quota",
      revoke_credentials: true,
    });
    expect(result.offboarding?.credentials_revoked_at).toBe(now);
    expect(
      (await capped.repository.sandboxUsage("default"))?.applications,
    ).toBe(1);
    expect(
      (await capped.repository.sandboxUsage("default"))!.storage_bytes,
    ).toBeGreaterThan(usage.storage_bytes);
    expect(
      await capped.control.workspace(
        admin,
        app.id,
        (workspace) => workspace.app,
      ),
    ).toMatchObject({ status: "archived" });
    await expect(
      capped.control.createApplication(admin, "No quota reset", ""),
    ).rejects.toMatchObject({ code: "SANDBOX_STORAGE_LIMIT" });
  });
  it("serializes concurrent app creation across instances and cannot reset limits by archiving or restarting", async () => {
    const first = limited({ applications: 2 });
    const second = limited({ applications: 2 });
    const results = await Promise.allSettled(
      [first, second, first, second].map(({ control }, index) =>
        control.createApplication(admin, `Concurrent ${index}`, ""),
      ),
    );
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(2);
    expect(
      results
        .filter((result) => result.status === "rejected")
        .map((result) => result.status === "rejected" && result.reason.code),
    ).toEqual(["SANDBOX_APPLICATION_LIMIT", "SANDBOX_APPLICATION_LIMIT"]);
    const app = (await first.repository.applications("default"))[0]!;
    await first.control.workspace(admin, app.id, (workspace) => {
      workspace.app.status = "archived";
    });
    const restarted = limited({ applications: 2 });
    await expect(
      restarted.control.createApplication(admin, "No reset", ""),
    ).rejects.toMatchObject({ status: 429, code: "SANDBOX_APPLICATION_LIMIT" });
    const outsider = await fixture.identity.verify(CONTROL_TOKENS.outsider);
    await restarted.control.createApplication(
      outsider,
      "Independent tenant",
      "",
    );
    expect(
      (await restarted.repository.sandboxUsage("default"))?.applications,
    ).toBe(2);
    expect(
      (await restarted.repository.sandboxUsage("other"))?.applications,
    ).toBe(1);
    await restarted.control.createApplication(
      admin,
      "Separate Production",
      "",
      "production",
    );
    expect(
      (await restarted.repository.sandboxUsage("default"))?.applications,
    ).toBe(2);
  });

  it("shares daily starts across apps, rejects concurrent excess before runtime work and resets on the UTC boundary", async () => {
    const { control, repository, app } = limited({ preview_starts_per_day: 1 });
    const applications = await Promise.all([
      control.createApplication(admin, "First", ""),
      control.createApplication(admin, "Second", ""),
    ]);
    const results = await Promise.allSettled(
      applications.map((application) =>
        control.simulate(admin, application.id, document),
      ),
    );
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({
      reason: { status: 429, code: "SANDBOX_PREVIEW_LIMIT" },
    });
    const response = await app.inject({
      method: "POST",
      url: `/control/api/studio/apps/${applications[0]!.id}/simulations`,
      headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
      payload: document,
    });
    expect(response.statusCode).toBe(429);
    expect(Number(response.headers["retry-after"])).toBe(86370);
    expect((await repository.sandboxUsage("default"))?.preview_starts).toBe(1);
    now += 86400;
    await control.simulate(admin, applications[0]!.id, document);
    expect((await repository.sandboxUsage("default"))?.preview_starts).toBe(1);
  });

  it("counts admitted input attempts against the minute budget without charging another daily start", async () => {
    const { control, repository } = limited({ preview_requests_per_minute: 2 });
    const application = await control.createApplication(
      admin,
      "Rate limited",
      "",
    );
    const simulation = await control.simulate(admin, application.id, document);
    const view = parseJson(simulation.view) as { revision: number };
    const input = {
      event: canonicalJson({ type: "selection", choice_id: "1" }),
      revision: view.revision,
      turn_id: "1".repeat(32),
    };
    await control.simulation(
      admin,
      application.id,
      simulation.id,
      "input",
      input,
    );
    await expect(
      control.simulation(admin, application.id, simulation.id, "input", input),
    ).rejects.toMatchObject({ code: "SANDBOX_RATE_LIMIT" });
    expect(await repository.sandboxUsage("default")).toMatchObject({
      preview_starts: 1,
      preview_requests: 2,
    });
    now += 60;
    await control.simulation(
      admin,
      application.id,
      simulation.id,
      "input",
      input,
    );
    expect(await repository.sandboxUsage("default")).toMatchObject({
      preview_starts: 1,
      preview_requests: 1,
    });
  });

  it("limits unpublished drafts and metadata storage atomically while permitting cleanup", async () => {
    const first = limited({ drafts_per_application: 1 });
    const application = await first.control.createApplication(
      admin,
      "Draft budget",
      "",
    );
    const draft = await first.control.saveDraft(admin, application.id, {
      ...document,
      title: "Keep one",
      base_version: 0,
    });
    await expect(
      first.control.saveDraft(admin, application.id, {
        ...document,
        title: "Too many",
        base_version: 0,
      }),
    ).rejects.toMatchObject({ code: "SANDBOX_DRAFT_LIMIT" });
    const usage = (await first.repository.sandboxUsage("default"))!;
    const small = limited({ storage_bytes: usage.storage_bytes - 1 });
    await expect(
      small.control.saveDraft(admin, application.id, {
        ...document,
        title: "Too much data",
        base_version: 0,
      }),
    ).rejects.toMatchObject({ code: "SANDBOX_STORAGE_LIMIT" });
    expect(
      (await small.repository.sandboxUsage("default"))?.storage_bytes,
    ).toBe(usage.storage_bytes);
    expect(
      (
        await small.app.inject({
          method: "DELETE",
          url: `/control/api/studio/apps/${application.id}/drafts/${draft.id}`,
          headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await small.repository.sandboxUsage("default"))!.storage_bytes,
    ).toBeLessThan(usage.storage_bytes);
  });

  it("rolls back admitted counters with workspace failure and keeps read-only usage tenant-scoped", async () => {
    const { control, repository, app } = limited();
    const application = await control.createApplication(
      admin,
      "Atomic counters",
      "",
    );
    const before = await repository.sandboxUsage("default");
    await expect(
      repository.workspace("default", application.id, (workspace) => {
        workspace.audit.unshift(
          control.audit(admin, "simulation.created", "2".repeat(32)),
        );
        throw new Error("Injected transaction failure");
      }),
    ).rejects.toThrow("Injected transaction failure");
    expect(await repository.sandboxUsage("default")).toEqual(before);
    const viewer = await app.inject({
      method: "GET",
      url: "/control/api/studio/sandbox-usage",
      headers: { authorization: "Bearer " + CONTROL_TOKENS.viewer },
    });
    expect(viewer.statusCode).toBe(200);
    expect(viewer.json().applications).toBe(1);
    const outsider = await app.inject({
      method: "GET",
      url: "/control/api/studio/sandbox-usage",
      headers: { authorization: "Bearer " + CONTROL_TOKENS.outsider },
    });
    expect(outsider.json().applications).toBe(0);
  });
});

import { expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import type { ProductionService } from "../../apps/api/src/application/production.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import { createMetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";

it.each(["live", "in-flight"])("pins %s WhatsApp conversations when the runtime cache fills", async mode => {
  const item = (id: number) => ({
    tenant_id: "owner", application_id: "a".repeat(32), provider_connection_id: "b".repeat(32),
    binding_id: id.toString(16).padStart(32, "0"), version_id: "c".repeat(32),
    integrations: [], grants: [], secrets: [], privacy_inputs: [],
  }) as unknown as MetaWorkflowConnection;
  const first = item(0);
  const query = vi.fn(async (_sql: string, params: unknown[]) => ({
    rows: mode === "live" && params[0] === first.binding_id ? [{live: 1}] : [],
  }));
  const runtime = createMetaWorkflowRuntime({
    pool: {query} as unknown as Pool, control: {} as ControlPlane, production: {} as ProductionService,
    configuration: {schema_version: 1, connections: []}, key: new Uint8Array(32).fill(17), clock: () => 100,
  });
  let release!: () => void, started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  const held = runtime.runTurn(first, "first", async () => {
    started();
    if (mode === "in-flight") await wait;
  });
  await entered;
  try {
    for (let i = 1; i <= 128; i++) await runtime.runTurn(item(i), "next-" + i, async () => undefined);
    expect(() => runtime.port.runtime!(first.binding_id)).not.toThrow();
    expect(query).toHaveBeenCalledWith(expect.stringContaining("connect_channel_sessions"), expect.any(Array));
  } finally {
    release();
    await held;
  }
});

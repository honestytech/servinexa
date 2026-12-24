import { describe, expect, it, vi } from "vitest";
import type { ProductionGrantDecision, ScopedProductionGrant } from "@servinexa/contracts";
import type { ScopedGrantTransaction } from "../../apps/api/src/application/scoped-production-grants.js";
import { PostgresProductionGrantAuthority } from "../../apps/api/src/infrastructure/production-grant-authority.js";

describe("historical production grant revocation", () => {
  it.each(["binding", "projection", "missing"])("completes exact-target revocation without a publication (asset source: %s)", async source => {
    const revoke = vi.fn(async () => undefined);
    const grant = {
      tenant_id: "owner", application_id: "app", binding_id: "binding", publication_id: "missing-version",
      market: {channel: "whatsapp"}, state: "revoked", authorization: "channel_owner",
    } as ScopedProductionGrant;
    const decision = {id: "revocation", operation: "revoke"} as ProductionGrantDecision;
    const query = vi.fn(async (statement: string, values?: unknown[]) => {
      if (statement.startsWith("SELECT document FROM connect_bindings"))
        return {rows: source === "binding" ? [{document: JSON.stringify({
          id: grant.binding_id, channel: "whatsapp", account_id: "owned-account",
        })}] : []};
      if (statement.includes("SELECT connection_id FROM servinexa_managed_meta_bindings"))
        return {rows: source === "projection" ? [{connection_id: "owned-account"}] : []};
      if (statement.includes("INSERT INTO servinexa_channel_controls"))
        return {rows: [{tenant_id: values![0], application_id: values![1], channel: values![2],
          asset: values![3], revision: 1, restricted: true, decision_id: decision.id}]};
      return {rows: []};
    });
    const authority = new PostgresProductionGrantAuthority({
      pool: {} as never, catalog: {} as never, staticConnections: [], clock: () => 100,
      revalidate: async () => undefined,
      managed: {configuration: {} as never, registry: {revoke} as never},
    });
    const client = {query};
    const tx = {authority: client} as unknown as ScopedGrantTransaction;
    await expect(authority.commitGrant(grant, tx, decision)).resolves.toBeUndefined();
    expect(revoke).toHaveBeenCalledWith(client, grant);
    const controls = query.mock.calls.filter(([statement]) =>
      statement.includes("INSERT INTO servinexa_channel_controls"));
    expect(controls).toHaveLength(source === "missing" ? 0 : 1);
    if (source !== "missing") expect(controls[0]![1]).toEqual([
      grant.tenant_id, grant.application_id, "whatsapp", "owned-account", true, decision.id,
    ]);
    expect(query.mock.calls.some(([statement]) => statement.includes("JOIN studio_versions"))).toBe(false);
  });
});

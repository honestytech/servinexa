import { generateKeyPairSync, randomUUID } from "node:crypto";
import {
  canonicalJson,
  cloneJson,
  digest,
  type ControlIdentity,
  type WorkspaceEntitlement,
} from "@servinexa/contracts";
import {
  BillingService,
  type BillingRepository,
} from "../../apps/api/src/application/billing.js";
import {
  ProductionService,
  type ProductionRecord,
  type ProductionRepository,
} from "../../apps/api/src/application/production.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { HybridDeliveryService } from "../../apps/api/src/application/hybrid-delivery.js";
import type { Workspace } from "../../apps/api/src/application/control-plane.js";
import { FileHybridDeliveryRepository } from "../../apps/api/src/infrastructure/hybrid-repository.js";
import { Ed25519HybridSigning } from "../../apps/api/src/infrastructure/hybrid-signing.js";
import { ControlHybridPublications } from "../../apps/api/src/infrastructure/hybrid-publications.js";
import { fixture } from "./fixtures.ts";

export const hybridOperator: ControlIdentity = {
  actor_id: "synthetic-operator",
  role: "operator",
  tenant_id: null,
  development: false,
  production_allowed: false,
};
export async function deliveryFixture(
  directory: string,
  runtimeDigest = "d".repeat(64),
) {
  const f = fixture(runtimeDigest, Math.floor(Date.now() / 1000));
  const scope = { ...f.scope, environment: "production" as const };
  let now = f.now,
    actorActive = true;
  const entitlement: WorkspaceEntitlement = {
    id: "synthetic-entitlement",
    revision: 1,
    state: "active",
    reason: "Synthetic only",
    period: {
      id: "synthetic-period",
      plan_id: "synthetic-plan",
      starts_at: now - 1,
      ends_at: now + 3600,
    },
  };
  const workspace: Workspace = {
    app: {
      id: scope.applicationId,
      tenant_id: scope.tenantId,
      environment: "production",
      name: "Synthetic",
      description: "",
      status: "active",
      version: 1,
      created_at: now,
    },
    drafts: [],
    integrations: [],
    simulations: [],
    audit: [],
    versions: [
      {
        id: "publication-1",
        draft_id: "synthetic-draft",
        version: 1,
        definition: canonicalJson(f.payload.experience),
        capabilities: "[]",
        fingerprint: digest(f.payload.experience),
        canvas: { positions: {}, names: {} },
        published_by: "synthetic-developer",
        published_at: now,
      },
    ],
    bindings: [
      {
        id: "synthetic-binding",
        name: "Synthetic approved capability-free binding",
        channel: "web_chat",
        enabled: true,
        execution_mode: "production",
        version_id: "publication-1",
      },
    ],
  };
  const publication = () => ({
    tenant_id: scope.tenantId,
    application_id: scope.applicationId,
    binding: cloneJson(workspace.bindings[0]!),
    version: cloneJson(
      workspace.versions.find(
        (version) => version.id === workspace.bindings[0]!.version_id,
      )!,
    ),
  });
  const record: ProductionRecord = {
    workspace_approval: {
      revision: 1,
      state: "approved",
      reference: "synthetic-external",
      approved_by: hybridOperator.actor_id,
      approved_at: now - 1,
      expires_at: now + 3600,
      changed_by: hybridOperator.actor_id,
      changed_at: now - 1,
      reason: "Synthetic external approval",
    },
    onboarding: {
      profile: {},
      status: "draft",
      revision: 1,
      documents: [],
      members: [],
      review_due_at: null,
    } as unknown as ProductionRecord["onboarding"],
    bound_admin: true,
    publications: [publication()],
    billing: {
      tenant_id: scope.tenantId,
      latestEntitlement: async () => entitlement,
    },
  };
  const productionRepository: ProductionRepository = {
    guard: async (_tenant, work) => {
      record.publications = [publication()];
      return work(record);
    },
    transaction: async (_tenant, work) => {
      record.publications = [publication()];
      return work(record, async (activation) => {
        record.activation = activation;
      });
    },
  };
  const billingRepository: BillingRepository = {
    read: async () => {
      throw new Error(
        "Must reuse the production guard's scoped billing reader",
      );
    },
    transaction: async () => {
      throw new Error("Not an issuance-side billing mutation");
    },
  };
  const billing = new BillingService(
    billingRepository,
    () => now,
    async () => {},
    () => false,
  );
  const production = new ProductionService(
    productionRepository,
    () => now,
    {},
    async () => {
      if (!actorActive) throw new ControlRejected(403, "FORBIDDEN");
    },
  );
  const approve = () =>
    production.change(hybridOperator, scope.tenantId, {
      revision: record.activation?.revision ?? 0,
      state: "active",
      reason: "Synthetic exact grant",
      expires_at: now + 1800,
      evidence_ref: "synthetic-technical-approval",
      grants: [
        {
          binding_id: workspace.bindings[0]!.id,
          version_id: workspace.bindings[0]!.version_id!,
        },
      ],
    });
  await approve();
  const signing = new Ed25519HybridSigning(
    f.root.privateKey,
    f.releaseKey.privateKey,
  );
  const repository = new FileHybridDeliveryRepository(directory);
  const service = new HybridDeliveryService({
    repository,
    signing,
    production,
    commercial: billing,
    publications: new ControlHybridPublications({
      workspace: async (tenant, application, work) => {
        if (tenant !== scope.tenantId || application !== scope.applicationId)
          throw new ControlRejected(404, "APPLICATION_NOT_FOUND");
        return work(cloneJson(workspace));
      },
    }),
    clock: () => now,
    newId: () => randomUUID(),
  });
  const runtime = generateKeyPairSync("ed25519");
  const input = {
    scope,
    bindingId: workspace.bindings[0]!.id,
    runtimeDigest,
    runtimePublicKey: runtime.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
    reason: "Synthetic explicit runtime enrollment",
  };
  return {
    f,
    scope,
    workspace,
    record,
    entitlement,
    production,
    service,
    repository,
    runtime,
    input,
    approve,
    directory,
    setTime: (value: number) => {
      now = value;
    },
    invalidateActor: () => {
      actorActive = false;
    },
  };
}

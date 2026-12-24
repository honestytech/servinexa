import type { Pool, PoolClient } from "pg";
import type {
  ControlIdentity,
  WorkspaceApproval,
  WorkspaceApprovalEvent,
} from "@servinexa/contracts";
import type {
  ProductionActivation,
  ProductionRepository,
  ProductionRecord,
} from "../application/production.js";
import { ControlRejected } from "../application/control-plane.js";
import type { OnboardingCase } from "../application/platform.js";
import type { ChannelPublication } from "../application/channels.js";
import { scopedBillingEntitlementReader } from "./billing-repository.js";
import { productionTransactionError } from "./production-transaction.js";

export class PostgresProductionRepository implements ProductionRepository {
  constructor(
    private readonly pool: Pool,
    private readonly clock: () => number,
    private readonly newId: () => string,
    private readonly privateDocuments = false,
    private readonly validateActor?: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
    private readonly scopedActivation = false,
  ) {}
  async transaction<T>(
    tenant: string,
    work: Parameters<ProductionRepository["transaction"]>[1],
  ): Promise<T> {
    return this.run(tenant, work, false);
  }
  async guard<T>(
    tenant: string,
    work: (record: ProductionRecord) => Promise<T>,
  ): Promise<T> {
    return this.run(tenant, work, true);
  }
  private async run<T>(
    tenant: string,
    work: Parameters<ProductionRepository["transaction"]>[1],
    shared: boolean,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      const result = await this.withClient<T>(client, tenant, work, shared);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  // The caller owns commit; source admission and its billing record share this guard.
  async withClient<T>(
    client: PoolClient,
    tenant: string,
    work: Parameters<ProductionRepository["transaction"]>[1],
    shared = true,
  ): Promise<T> {
      if (this.scopedActivation) {
        try {
          await client.query(
            "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,770622))",
            ["scoped.production:" + tenant],
          );
        } catch (error) {
          throw productionTransactionError(error);
        }
      }
      const row = (
        await client.query(
          `SELECT profile,status,revision,review_due_at FROM customer_onboarding WHERE customer_id=$1 FOR ${shared ? "SHARE" : "UPDATE"}`,
          [tenant],
        )
      ).rows[0];
      if (!row) throw new ControlRejected(404, "ONBOARDING_NOT_FOUND");
      const members = (
        await client.query(
          `SELECT id,email,role,identity FROM customer_members WHERE customer_id=$1 ORDER BY id FOR ${shared ? "SHARE" : "UPDATE"}`,
          [tenant],
        )
      ).rows;
      const documents = (
        await client.query(
          `SELECT id,category,expires_at,retention_until,sha256,object_key,size,content_type${
            this.privateDocuments
              ? ",EXISTS(SELECT 1 FROM servinexa_private_documents p WHERE p.document_id=customer_documents.id) AS stored"
              : ""
          }
           FROM customer_documents WHERE customer_id=$1 ORDER BY id FOR SHARE`,
          [tenant],
        )
      ).rows as OnboardingCase["documents"];
      const publications = (
        await client.query(
          `SELECT b.document binding,v.document version,a.id application_id,a.tenant_id
         FROM connect_bindings b JOIN studio_applications a ON a.id=b.application_id
         JOIN studio_versions v ON v.application_id=a.id AND v.id=b.version_id
         WHERE a.tenant_id=$1 AND a.document::jsonb->>'status'='active'
         AND coalesce(a.document::jsonb->>'environment','production')='production'
         ORDER BY b.id FOR SHARE OF b,a,v`,
          [tenant],
        )
      ).rows.map((entry) => ({
        tenant_id: entry.tenant_id as string,
        application_id: entry.application_id as string,
        binding: JSON.parse(entry.binding as string),
        version: JSON.parse(entry.version as string),
      })) as ChannelPublication[];
      const current = (
        await client.query(
          "SELECT document FROM servinexa_production_activations WHERE customer_id=$1",
          [tenant],
        )
      ).rows[0];
      let document = current
        ? (JSON.parse(
            current.document as string,
          ) as Partial<ProductionActivation> & {
            workspace_approval?: WorkspaceApproval;
          })
        : {};
      const approvalEvents = async () =>
        (
          await client.query(
            `SELECT id,actor,reason,created_at,document FROM servinexa_production_events
           WHERE customer_id=$1 AND document::jsonb ? 'workspace_approval'
           ORDER BY created_at DESC,id DESC LIMIT 20`,
            [tenant],
          )
        ).rows.map((event) => ({
          id: event.id,
          actor: event.actor,
          reason: event.reason,
          created_at: event.created_at,
          approval: JSON.parse(event.document as string).workspace_approval,
        })) as WorkspaceApprovalEvent[];
      const record: ProductionRecord = {
        ...(this.scopedActivation ? {
          workspace_suspended: (await client.query(
            "SELECT state FROM servinexa_production_workspace_suspensions WHERE tenant_id=$1 FOR SHARE",
            [tenant],
          )).rows[0]?.state === "suspended",
        } : {}),
        ...(document.workspace_approval
          ? { workspace_approval: document.workspace_approval }
          : {}),
        loadApprovalEvents: approvalEvents,
        transaction:client,
        billing: scopedBillingEntitlementReader(client, tenant),
        ...(this.validateActor
          ? {
              revalidateActor: (actor: ControlIdentity) =>
                this.validateActor!(actor, client),
            }
          : {}),
        onboarding: {
          ...row,
          profile: JSON.parse(row.profile as string),
          documents,
          members,
        } as OnboardingCase,
        bound_admin: members.some(
          (member) =>
            member.role === "admin" &&
            typeof member.identity === "string" &&
            /^https:\/\/accounts\.google\.com\|[^|\s]{1,255}$/.test(
              member.identity,
            ),
        ),
        publications,
        ...(document.revision !== undefined
          ? {
              activation: Object.fromEntries(
                Object.entries(document).filter(
                  ([key]) => key !== "workspace_approval",
                ),
              ) as unknown as ProductionActivation,
            }
          : {}),
      };
      const persist = async (
        actor: string,
        reason: string,
        evidence: object,
      ) => {
        const event = { id: this.newId(), created_at: this.clock() };
        await client.query(
          "INSERT INTO servinexa_production_activations(customer_id,document) VALUES($1,$2) ON CONFLICT(customer_id) DO UPDATE SET document=EXCLUDED.document",
          [tenant, JSON.stringify(document)],
        );
        await client.query(
          "INSERT INTO servinexa_production_events(id,customer_id,actor,reason,document,created_at) VALUES($1,$2,$3,$4,$5,$6)",
          [
            event.id,
            tenant,
            actor,
            reason,
            JSON.stringify(evidence),
            event.created_at,
          ],
        );
        return event;
      };
      const result = await work(
        record,
        async (activation, actor, reason) => {
          document = { ...document, ...activation };
          await persist(actor, reason, activation);
        },
        async (approval, actor, reason) => {
          document = { ...document, workspace_approval: approval };
          const event = await persist(actor, reason, {
            workspace_approval: approval,
          });
          record.workspace_approval_events = [
            { ...event, actor, reason, approval },
            ...(record.workspace_approval_events ?? []),
          ].slice(0, 20);
        },
      );
      return result as T;
  }
}

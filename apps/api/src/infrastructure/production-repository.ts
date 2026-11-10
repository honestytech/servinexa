import type { Pool, PoolClient } from "pg";
import type { ControlIdentity } from "@servinexa/contracts";
import type {
  ProductionActivation,
  ProductionRepository,
  ProductionRecord,
} from "../application/production.js";
import { ControlRejected } from "../application/control-plane.js";
import type { OnboardingCase } from "../application/platform.js";
import type { ChannelPublication } from "../application/channels.js";
import { scopedBillingEntitlementReader } from "./billing-repository.js";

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
  ) {}
  async transaction<T>(
    tenant: string,
    work: Parameters<ProductionRepository["transaction"]>[1],
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      const row = (
        await client.query(
          "SELECT profile,status,revision,review_due_at FROM customer_onboarding WHERE customer_id=$1 FOR UPDATE",
          [tenant],
        )
      ).rows[0];
      if (!row) throw new ControlRejected(404, "ONBOARDING_NOT_FOUND");
      const members = (
        await client.query(
          "SELECT id,email,role,identity FROM customer_members WHERE customer_id=$1 ORDER BY id FOR UPDATE",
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
      const record: ProductionRecord = {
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
        ...(current
          ? {
              activation: JSON.parse(
                current.document as string,
              ) as ProductionActivation,
            }
          : {}),
      };
      const result = await work(record, async (activation, actor, reason) => {
        await client.query(
          "INSERT INTO servinexa_production_activations(customer_id,document) VALUES($1,$2) ON CONFLICT(customer_id) DO UPDATE SET document=EXCLUDED.document",
          [tenant, JSON.stringify(activation)],
        );
        await client.query(
          "INSERT INTO servinexa_production_events(id,customer_id,actor,reason,document,created_at) VALUES($1,$2,$3,$4,$5,$6)",
          [
            this.newId(),
            tenant,
            actor,
            reason,
            JSON.stringify(activation),
            this.clock(),
          ],
        );
      });
      await client.query("COMMIT");
      return result as T;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

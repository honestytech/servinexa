import type { Pool } from "pg";
import type {
  OnboardingCase,
  PlatformRepository,
} from "../application/platform.js";
import { ControlRejected } from "../application/control-plane.js";
import type { StudioRole } from "@servinexa/contracts";

export class PostgresPlatformRepository implements PlatformRepository {
  constructor(
    private readonly pool: Pool,
    private readonly clock: () => number,
    private readonly newId: () => string,
    private readonly privateDocuments = false,
    private readonly localDocumentExists?: (id: string) => Promise<boolean>,
  ) {}
  async onboarding<T>(
    tenant: string,
    work: Parameters<PlatformRepository["onboarding"]>[1],
    actor: string,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const row = (
        await client.query(
          "SELECT profile,status,revision,review_due_at FROM customer_onboarding WHERE customer_id=$1 FOR UPDATE",
          [tenant],
        )
      ).rows[0] as
        | {
            profile: string;
            status: OnboardingCase["status"];
            revision: number;
            review_due_at: number | null;
          }
        | undefined;
      if (!row) throw new ControlRejected(404, "ONBOARDING_NOT_FOUND");
      const documents = (
        await client.query(
          `SELECT id,category,content_type,size,created_at,expires_at,retention_until${
            this.privateDocuments
              ? ",EXISTS(SELECT 1 FROM servinexa_private_documents p WHERE p.document_id=customer_documents.id) AS stored"
              : this.localDocumentExists
                ? ",object_key"
                : ""
          }
           FROM customer_documents WHERE customer_id=$1 ORDER BY created_at,id`,
          [tenant],
        )
      ).rows as OnboardingCase["documents"];
      if (this.localDocumentExists)
        for (const document of documents) {
          const key = (document as typeof document & { object_key?: string })
            .object_key;
          document.stored =
            !!document.id &&
            key === "private-filesystem/" + document.id &&
            (await this.localDocumentExists(document.id));
          delete (document as typeof document & { object_key?: string })
            .object_key;
        }
      const record: OnboardingCase = {
        ...row,
        profile: JSON.parse(row.profile) as OnboardingCase["profile"],
        documents,
        events: (
          await client.query(
            "SELECT id,action,actor,reason,created_at FROM customer_review_events WHERE customer_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100",
            [tenant],
          )
        ).rows as NonNullable<OnboardingCase["events"]>,
        members: (
          await client.query(
            "SELECT id,email,role FROM customer_members WHERE customer_id=$1 ORDER BY id FOR UPDATE",
            [tenant],
          )
        ).rows as OnboardingCase["members"],
      };
      const before = new Map(
        record.members.map((member) => [member.id, { ...member }]),
      );
      const events: { action: string; reason: string }[] = [];
      const result = work(record, (action, reason = "") =>
        events.push({ action, reason }),
      );
      if (record.revision !== row.revision) {
        await client.query(
          "UPDATE customer_onboarding SET profile=$2,status=$3,revision=$4,review_due_at=$5,updated_at=$6 WHERE customer_id=$1",
          [
            tenant,
            JSON.stringify(record.profile),
            record.status,
            record.revision,
            record.review_due_at,
            this.clock(),
          ],
        );
        await client.query("UPDATE customers SET name=$2 WHERE id=$1", [
          tenant,
          record.profile.name,
        ]);
      }
      if (events.length) {
        for (const member of record.members) {
          const previous = before.get(member.id);
          if (!previous)
            await client.query(
              "INSERT INTO customer_members(id,customer_id,email,role,created_at) VALUES($1,$2,$3,$4,$5)",
              [member.id, tenant, member.email, member.role, this.clock()],
            );
          else if (previous.role !== member.role)
            await client.query(
              "UPDATE customer_members SET role=$3 WHERE id=$1 AND customer_id=$2",
              [member.id, tenant, member.role],
            );
        }
        for (const id of before.keys())
          if (!record.members.some((member) => member.id === id))
            await client.query(
              "DELETE FROM customer_members WHERE id=$1 AND customer_id=$2",
              [id, tenant],
            );
        for (const event of events)
          await client.query(
            "INSERT INTO customer_review_events(id,customer_id,action,actor,reason,created_at) VALUES($1,$2,$3,$4,$5,$6)",
            [
              this.newId(),
              tenant,
              event.action,
              actor,
              event.reason,
              this.clock(),
            ],
          );
      }
      await client.query("COMMIT");
      return result as T;
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlRejected(409, "MEMBER_CONFLICT");
      throw error;
    } finally {
      client.release();
    }
  }
  async members(tenant: string) {
    return (
      await this.pool.query(
        "SELECT id,email,role FROM customer_members WHERE customer_id=$1 ORDER BY id",
        [tenant],
      )
    ).rows as { id: string; email: string; role: string }[];
  }
  async membership(issuer: string, subject: string, email: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const identity = issuer + "|" + subject;
      const row = (
        await client.query(
          `SELECT id,customer_id,role,identity FROM customer_members
        WHERE identity=$1 OR (lower(email)=$2 AND identity IS NULL) ORDER BY identity NULLS LAST LIMIT 1 FOR UPDATE`,
          [identity, email.toLowerCase()],
        )
      ).rows[0] as
        | {
            id: string;
            customer_id: string;
            role: Exclude<StudioRole, "operator">;
            identity: string | null;
          }
        | undefined;
      if (!row) {
        await client.query("COMMIT");
        return undefined;
      }
      if (!["admin", "editor", "viewer"].includes(row.role))
        throw new ControlRejected(403, "FORBIDDEN");
      if (!row.identity)
        await client.query(
          "UPDATE customer_members SET identity=$2,token_hash=NULL WHERE id=$1",
          [row.id, identity],
        );
      await client.query("COMMIT");
      return { id: row.id, tenant_id: row.customer_id, role: row.role };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

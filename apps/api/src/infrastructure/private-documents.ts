import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { Pool } from "pg";
import type { ControlIdentity } from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-plane.js";
import type {
  PrivateDocuments,
  PrivateDocumentUpload,
} from "../application/platform.js";
import type { LocalDocumentFiles } from "./local-document-files.js";

const maximum = 5 * 1024 * 1024;
const types = ["application/pdf", "image/png", "image/jpeg"];
export class PostgresPrivateDocuments implements PrivateDocuments {
  private readonly key: Buffer;
  constructor(
    private readonly pool: Pool,
    executionKey: Uint8Array,
    private readonly clock: () => number,
    private readonly newId: () => string,
    private readonly retentionDays: number,
    private readonly validateActor: (actor: ControlIdentity) => Promise<void>,
    private readonly files?: LocalDocumentFiles,
  ) {
    if (files && process.env.NODE_ENV === "production")
      throw new Error("Local document files are forbidden in production");
    if (
      executionKey.length !== 32 ||
      !Number.isInteger(retentionDays) ||
      retentionDays < 1 ||
      retentionDays > 3650
    )
      throw new Error("Explicit document encryption and retention required");
    this.key = Buffer.from(
      hkdfSync(
        "sha256",
        executionKey,
        Buffer.alloc(0),
        "servinexa.private-documents.v1",
        32,
      ),
    );
  }
  private scope(actor: ControlIdentity, tenant: string) {
    if (actor.role !== "operator" && requireRole(actor) !== tenant)
      throw new ControlRejected(403, "FORBIDDEN");
  }
  private async mutate(
    actor: ControlIdentity,
    revision: number,
    work: (client: import("pg").PoolClient, tenant: string) => Promise<void>,
    action: string,
  ) {
    const tenant = requireRole(actor, true, true);
    if (!Number.isSafeInteger(revision) || revision < 1)
      throw new ControlRejected(422, "INVALID_REVISION");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      const row = (
        await client.query(
          "SELECT revision,status FROM customer_onboarding WHERE customer_id=$1 FOR UPDATE",
          [tenant],
        )
      ).rows[0];
      if (!row) throw new ControlRejected(404, "ONBOARDING_NOT_FOUND");
      if (row.revision !== revision)
        throw new ControlRejected(409, "ONBOARDING_CONFLICT");
      if (["submitted", "under_review"].includes(row.status))
        throw new ControlRejected(409, "SUBMISSION_LOCKED");
      await this.validateActor(actor);
      await work(client, tenant);
      await client.query(
        "UPDATE customer_onboarding SET status='draft',review_due_at=NULL,revision=revision+1,updated_at=$2 WHERE customer_id=$1",
        [tenant, this.clock()],
      );
      await client.query(
        "INSERT INTO customer_review_events(id,customer_id,action,actor,reason,created_at) VALUES($1,$2,$3,$4,'',$5)",
        [this.newId(), tenant, action, actor.actor_id, this.clock()],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async upload(actor: ControlIdentity, source: PrivateDocumentUpload) {
    requireRole(actor, true, true);
    const bytes = Buffer.from(source.bytes),
      now = this.clock();
    const valid =
      source.content_type === "application/pdf"
        ? bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
        : source.content_type === "image/png"
          ? bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : source.content_type === "image/jpeg" &&
            bytes[0] === 255 &&
            bytes[1] === 216 &&
            bytes[2] === 255;
    if (
      !types.includes(source.content_type) ||
      !bytes.length ||
      bytes.length > maximum ||
      !valid ||
      !["business_registration", "representative_authorization"].includes(
        source.category,
      ) ||
      (source.expires_at !== null &&
        (!Number.isFinite(source.expires_at) || source.expires_at <= now))
    )
      throw new ControlRejected(422, "INVALID_DOCUMENT");
    let written: string | undefined;
    try {
      await this.mutate(
        actor,
        source.revision,
        async (client, tenant) => {
          const usage = (
            await client.query(
              "SELECT count(*)::integer count,COALESCE(sum(size),0)::bigint bytes FROM customer_documents WHERE customer_id=$1",
              [tenant],
            )
          ).rows[0];
          if (
            usage.count >= 20 ||
            Number(usage.bytes) + bytes.length > 50 * 1024 * 1024
          )
            throw new ControlRejected(409, "DOCUMENT_QUOTA_EXCEEDED");
          const id = this.newId(),
            nonce = randomBytes(12);
          await client.query("SELECT pg_advisory_xact_lock(770616)");
          const total = this.files
            ? await this.files.usage()
            : Number(
                (
                  await client.query(
                    "SELECT COALESCE(sum(octet_length(ciphertext)),0)::bigint bytes FROM servinexa_private_documents",
                  )
                ).rows[0].bytes,
              );
          if (total + bytes.length + 28 > 512 * 1024 * 1024)
            throw new ControlRejected(409, "DOCUMENT_QUOTA_EXCEEDED");
          const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
          cipher.setAAD(Buffer.from(tenant + "\0" + id));
          const encrypted = Buffer.concat([
            nonce,
            cipher.update(bytes),
            cipher.final(),
            cipher.getAuthTag(),
          ]);
          await client.query(
            "INSERT INTO customer_documents(id,customer_id,category,content_type,object_key,size,sha256,expires_at,retention_until,uploaded_by,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
            [
              id,
              tenant,
              source.category,
              source.content_type,
              (this.files ? "private-filesystem/" : "private-postgres/") + id,
              bytes.length,
              createHash("sha256").update(bytes).digest("hex"),
              source.expires_at,
              now + this.retentionDays * 86400,
              actor.actor_id,
              now,
            ],
          );
          if (this.files) {
            await this.files.write(id, encrypted);
            written = id;
          } else {
            await client.query(
              "INSERT INTO servinexa_private_documents(document_id,ciphertext) VALUES($1,$2)",
              [id, encrypted],
            );
          }
        },
        "document.uploaded",
      );
    } catch (error) {
      if (written && this.files) await this.files.remove(written);
      throw error;
    }
  }
  async download(actor: ControlIdentity, tenant: string, id: string) {
    this.scope(actor, tenant);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const row = (
        await client.query(
          this.files
            ? `SELECT d.id,d.content_type,d.size,d.sha256,d.retention_until
               FROM customer_documents d WHERE d.customer_id=$1 AND d.id=$2
               AND d.object_key='private-filesystem/'||d.id FOR SHARE OF d`
            : `SELECT d.id,d.content_type,d.size,d.sha256,d.retention_until,p.ciphertext
               FROM customer_documents d JOIN servinexa_private_documents p ON p.document_id=d.id
               WHERE d.customer_id=$1 AND d.id=$2 FOR SHARE OF d,p`,
          [tenant, id],
        )
      ).rows[0];
      if (!row) throw new ControlRejected(404, "DOCUMENT_NOT_FOUND");
      if (row.retention_until <= this.clock())
        throw new ControlRejected(410, "DOCUMENT_RETENTION_EXPIRED");
      await this.validateActor(actor);
      const encrypted = this.files
        ? await this.files.read(id)
        : (row.ciphertext as Buffer);
      if (!encrypted) throw new ControlRejected(404, "DOCUMENT_NOT_FOUND");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        encrypted.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(tenant + "\0" + id));
      decipher.setAuthTag(encrypted.subarray(-16));
      const bytes = Buffer.concat([
        decipher.update(encrypted.subarray(12, -16)),
        decipher.final(),
      ]);
      if (
        bytes.length !== row.size ||
        createHash("sha256").update(bytes).digest("hex") !== row.sha256
      )
        throw new Error("Private document integrity failure");
      await client.query(
        "INSERT INTO customer_review_events(id,customer_id,action,actor,reason,created_at) VALUES($1,$2,'document.downloaded',$3,'',$4)",
        [this.newId(), tenant, actor.actor_id, this.clock()],
      );
      await client.query("COMMIT");
      return { bytes, content_type: row.content_type as string };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async remove(actor: ControlIdentity, id: string, revision: number) {
    await this.mutate(
      actor,
      revision,
      async (client, tenant) => {
        const result = await client.query(
          "DELETE FROM customer_documents WHERE customer_id=$1 AND id=$2 RETURNING id",
          [tenant, id],
        );
        if (!result.rowCount)
          throw new ControlRejected(404, "DOCUMENT_NOT_FOUND");
      },
      "document.deleted",
    );
    if (this.files) await this.files.remove(id);
  }
  async purge() {
    if (this.files) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(770616)");
        const retained = await client.query(
          "SELECT id FROM customer_documents WHERE object_key='private-filesystem/'||id AND retention_until>$1",
          [this.clock()],
        );
        await this.files.purge(
          new Set(retained.rows.map((row) => row.id as string)),
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      return;
    }
    await this.pool.query(
      `DELETE FROM servinexa_private_documents p USING customer_documents d
       WHERE p.document_id=d.id AND d.retention_until<=$1`,
      [this.clock()],
    );
  }
}

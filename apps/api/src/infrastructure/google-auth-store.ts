import type { Pool } from "pg";
import { randomBytes } from "node:crypto";
import type { StudioRole } from "@servinexa/contracts";
import type { AuthPortal } from "../config/google-auth.js";
import { ControlRejected } from "../application/control-plane.js";

export const googleIssuer = "https://accounts.google.com";
export interface GoogleSession {
  token_hash: string;
  member_id: string | null;
  subject: string;
  operator_domain: string | null;
  created_at: number;
  expires_at: number;
}
export class PostgresGoogleAuthStore {
  constructor(private readonly pool: Pool) {}
  async start(
    state: string,
    nonce: string,
    challenge: string,
    portal: AuthPortal,
    now: number,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(770612)");
      await client.query(
        "DELETE FROM servinexa_auth_transactions WHERE expires_at <= $1",
        [now],
      );
      const count = await client.query(
        "SELECT count(*)::int AS count FROM servinexa_auth_transactions",
      );
      if (count.rows[0].count >= 1000)
        throw new ControlRejected(429, "SIGN_IN_BUSY");
      await client.query(
        "INSERT INTO servinexa_auth_transactions(state_hash,nonce_hash,challenge,portal,expires_at) VALUES($1,$2,$3,$4,$5)",
        [state, nonce, challenge, portal, now + 600],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlRejected(409, "SIGN_IN_REPLAY");
      throw error;
    } finally {
      client.release();
    }
  }
  async consume(
    state: string,
    nonce: string,
    challenge: string,
    portal: AuthPortal,
    now: number,
  ) {
    const result = await this.pool.query(
      `DELETE FROM servinexa_auth_transactions
       WHERE state_hash=$1 AND nonce_hash=$2 AND challenge=$3 AND portal=$4 AND expires_at>$5 RETURNING state_hash`,
      [state, nonce, challenge, portal, now],
    );
    if (result.rowCount !== 1)
      throw new ControlRejected(401, "OIDC_EXCHANGE_REJECTED");
  }
  async member(
    subject: string,
    email: string,
    mayClaimInvitation: boolean,
    signup?: { now: number },
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const identity = googleIssuer + "|" + subject;
      if (signup) {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))",
          [email],
        );
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770614))",
          [identity],
        );
      }
      const bound = await client.query(
        "SELECT id,customer_id,role,identity FROM customer_members WHERE identity=$1 LIMIT 2 FOR UPDATE",
        [identity],
      );
      let rows = bound.rows.length
        ? bound.rows
        : mayClaimInvitation
          ? (
              await client.query(
                "SELECT id,customer_id,role,identity FROM customer_members WHERE lower(email)=$1 AND identity IS NULL LIMIT 2 FOR UPDATE",
                [email],
              )
            ).rows
          : [];
      if (!rows.length && signup) {
        const existingEmail = await client.query(
          "SELECT id FROM customer_members WHERE lower(email)=$1 LIMIT 2 FOR UPDATE",
          [email],
        );
        if (existingEmail.rows.length)
          throw new ControlRejected(403, "VERIFIED_INVITATION_REQUIRED");
        const newId = () => randomBytes(16).toString("hex"),
          tenantId = newId(),
          memberId = newId();
        await client.query("INSERT INTO customers(id,name) VALUES($1,$2)", [
          tenantId,
          "New workspace",
        ]);
        await client.query(
          `INSERT INTO customer_onboarding(customer_id,profile,status,revision,review_due_at,updated_at)
          VALUES($1,$2,'draft',1,NULL,$3)`,
          [
            tenantId,
            JSON.stringify({
              name: "",
              country: "",
              registration_number: "",
              business_address: "",
              representative_name: "",
              representative_email: "",
              service_description: "",
            }),
            signup.now,
          ],
        );
        rows = (
          await client.query(
            `INSERT INTO customer_members(id,customer_id,email,role,identity,created_at)
            VALUES($1,$2,$3,'admin',$4,$5) RETURNING id,customer_id,role,identity`,
            [memberId, tenantId, email, identity, signup.now],
          )
        ).rows;
        await client.query(
          `INSERT INTO customer_review_events(id,customer_id,action,actor,reason,created_at)
          VALUES($1,$2,'onboarding.registered.google',$3,'', $4)`,
          [newId(), tenantId, "member." + memberId, signup.now],
        );
      }
      if (
        rows.length !== 1 ||
        !["admin", "editor", "viewer"].includes(rows[0].role)
      )
        throw new ControlRejected(403, "VERIFIED_INVITATION_REQUIRED");
      const row = rows[0]!;
      if (!row.identity)
        await client.query(
          "UPDATE customer_members SET identity=$2,token_hash=NULL WHERE id=$1",
          [row.id, identity],
        );
      await client.query("COMMIT");
      return {
        id: row.id as string,
        tenant_id: row.customer_id as string,
        role: row.role as Exclude<StudioRole, "operator">,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlRejected(403, "VERIFIED_INVITATION_REQUIRED");
      throw error;
    } finally {
      client.release();
    }
  }
  async issue(session: GoogleSession) {
    await this.pool.query(
      `WITH expired AS (DELETE FROM servinexa_auth_sessions WHERE expires_at <= $5)
       INSERT INTO servinexa_auth_sessions(token_hash,member_id,subject,operator_domain,created_at,expires_at)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
        session.token_hash,
        session.member_id,
        session.subject,
        session.operator_domain,
        session.created_at,
        session.expires_at,
      ],
    );
  }
  async session(
    hash: string,
    now: number,
    reader: Pick<Pool, "query"> = this.pool,
  ) {
    return (
      await reader.query(
        `SELECT s.*,m.customer_id AS tenant_id,m.role,m.identity
       FROM servinexa_auth_sessions s LEFT JOIN customer_members m ON m.id=s.member_id
       WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>$2`,
        [hash, now],
      )
    ).rows[0] as
      | (GoogleSession & {
          tenant_id: string | null;
          role: string | null;
          identity: string | null;
        })
      | undefined;
  }
  async revoke(hash: string, now: number) {
    await this.pool.query(
      "UPDATE servinexa_auth_sessions SET revoked_at=$2 WHERE token_hash=$1 AND revoked_at IS NULL",
      [hash, now],
    );
  }
}

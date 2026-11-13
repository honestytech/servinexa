import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ControlIdentity } from "@servinexa/contracts";
import { ControlRejected } from "../application/control-plane.js";
import type { EmailAuthConfiguration } from "../config/email-auth.js";
import type { GoogleAuthConfiguration } from "../config/google-auth.js";
import type { EmailCodeDelivery } from "./email-delivery.js";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const roles = ["admin", "editor", "viewer"];
const newId = () => randomBytes(16).toString("hex");
export const emailSessionPattern = /^svx_email_session_[A-Za-z0-9_-]{43}$/;
const denied = () => new ControlRejected(401, "EMAIL_CODE_REJECTED");
const limited = () => new ControlRejected(429, "EMAIL_SIGN_IN_BUSY");
type Purpose = "login" | "signup" | "link";
type Challenge = {
  id: string;
  email: string;
  email_key: string;
  member_id: string | null;
  purpose: Purpose;
  eligible: boolean;
  ready: boolean;
  attempts: number;
  code_hash: string;
  expires_at: number;
};

export class EmailAuth {
  readonly #proofs = new WeakMap<ControlIdentity, string>();
  constructor(
    private readonly pool: Pool,
    private readonly config: EmailAuthConfiguration,
    private readonly google: GoogleAuthConfiguration,
    private readonly delivery: EmailCodeDelivery,
    private readonly clock: () => number,
    private readonly signup: boolean,
    private readonly validateActor: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
  ) {}

  private key(value: string) {
    return createHmac("sha256", Buffer.from(this.config.codePepper, "hex"))
      .update(value)
      .digest("hex");
  }
  private normalize(email: string) {
    if (
      typeof email !== "string" ||
      email.length > 254 ||
      !/^[^@\s]{1,128}@[^@\s]{1,200}\.[^@\s]{2,63}$/.test(email)
    )
      throw new ControlRejected(422, "INVALID_EMAIL_REQUEST");
    const normalized = email.toLowerCase();
    if (
      !normalized
        .split("@")[1]!
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      throw new ControlRejected(422, "INVALID_EMAIL_REQUEST");
    return normalized;
  }
  private async transaction<T>(
    work: (client: PoolClient, now: number) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Serializes bounded rate accounting and redemption across API replicas.
      await client.query("SELECT pg_advisory_xact_lock(770621)");
      const now = this.clock();
      await client.query(
        "DELETE FROM servinexa_email_challenges WHERE expires_at<=$1",
        [now],
      );
      await client.query(
        "DELETE FROM servinexa_email_rates WHERE expires_at<=$1",
        [now],
      );
      await client.query(
        "DELETE FROM servinexa_email_sessions WHERE expires_at<=$1",
        [now],
      );
      const result = await work(client, now);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async budget(
    client: PoolClient,
    email: string | undefined,
    ip: string,
    operation: "start" | "attempt",
    now: number,
  ) {
    const keys = [
      this.key("ip:" + ip),
      ...(email ? [this.key("email:" + email)] : []),
    ];
    const count = (
      await client.query(
        "SELECT count(*)::int AS count FROM servinexa_email_rates",
      )
    ).rows[0].count;
    if (count + keys.length > 10000) return false;
    const rows = [];
    for (const key of keys) {
      await client.query(
        "INSERT INTO servinexa_email_rates(key,expires_at) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [key, now + 3600],
      );
      rows.push(
        (
          await client.query(
            "SELECT * FROM servinexa_email_rates WHERE key=$1",
            [key],
          )
        ).rows[0],
      );
    }
    if (
      rows.some((row, i) =>
        operation === "start"
          ? row.starts >= (i === 0 ? 20 : 5) ||
            (i > 0 && row.starts > 0 && row.last_start > now - 60)
          : row.attempts >= (i === 0 ? 100 : 20),
      )
    )
      return false;
    for (const key of keys)
      await client.query(
        operation === "start"
          ? "UPDATE servinexa_email_rates SET starts=starts+1,last_start=$2::double precision,expires_at=$2::double precision+3600 WHERE key=$1"
          : "UPDATE servinexa_email_rates SET attempts=attempts+1,expires_at=$2::double precision+3600 WHERE key=$1",
        [key, now],
      );
    return true;
  }
  private allowedEmail(email: string) {
    const domain = email.toLowerCase().split("@")[1]?.replace(/\.$/, "");
    return !!domain && !this.google.operatorDomains.includes(domain);
  }
  private allowedMember(row: {
    email: string;
    identity: string;
    customer_id: string;
    role: string;
  }) {
    return (
      roles.includes(row.role) &&
      this.allowedEmail(row.email) &&
      !this.google.tenantDomains?.[row.customer_id] &&
      !this.google.operatorSubjects.some(
        (subject) => row.identity === "https://accounts.google.com|" + subject,
      )
    );
  }
  private async currentMember(
    client: Pick<Pool, "query">,
    id: string,
    email: string,
  ) {
    const result = await client.query(
      `SELECT m.* FROM customer_members m JOIN servinexa_email_bindings b ON b.member_id=m.id
       WHERE m.id=$1 AND b.email=$2 AND lower(m.email)=b.email AND m.identity=b.member_identity`,
      [id, email],
    );
    const row = result.rows[0];
    return row && this.allowedMember(row) ? row : undefined;
  }
  private async linkActor(
    client: PoolClient,
    actor: ControlIdentity,
    email: string,
  ) {
    if (
      actor.role === "operator" ||
      !actor.tenant_id ||
      !/^member\.[a-f0-9]{32}$/.test(actor.actor_id)
    )
      throw new ControlRejected(403, "CUSTOMER_REQUIRED");
    await this.validateActor(actor, client);
    const row = (
      await client.query(
        "SELECT * FROM customer_members WHERE id=$1 FOR UPDATE",
        [actor.actor_id.slice(7)],
      )
    ).rows[0];
    if (
      !row ||
      row.customer_id !== actor.tenant_id ||
      row.role !== actor.role ||
      row.email.toLowerCase() !== email ||
      !row.identity ||
      !this.allowedMember(row)
    )
      throw new ControlRejected(403, "EMAIL_LINK_REJECTED");
    return row;
  }
  async start(
    source: {
      email: string;
      language: "en" | "fr";
      intent?: "login" | "signup";
    },
    ip: string,
    actor?: ControlIdentity,
  ) {
    const email = this.normalize(source.email);
    if (
      !["en", "fr"].includes(source.language) ||
      (!actor && !["login", "signup"].includes(source.intent ?? ""))
    )
      throw new ControlRejected(422, "INVALID_EMAIL_REQUEST");
    const purpose: Purpose = actor ? "link" : source.intent!;
    const challenge = randomBytes(32).toString("base64url");
    const code = randomInt(100000000).toString().padStart(8, "0");
    const issued = await this.transaction(async (client, now) => {
      const link = actor
        ? await this.linkActor(client, actor, email)
        : undefined;
      if (!(await this.budget(client, email, ip, "start", now)))
        return { busy: true };
      if (
        (
          await client.query(
            "SELECT count(*)::int AS count FROM servinexa_email_challenges",
          )
        ).rows[0].count >= 1000
      )
        return { busy: true };
      let eligible = false,
        memberId: string | null = null;
      if (link) {
        const collision = await client.query(
          "SELECT member_id FROM servinexa_email_bindings WHERE email=$1 AND member_id<>$2",
          [email, link.id],
        );
        eligible = collision.rows.length === 0;
        memberId = link.id;
      } else if (purpose === "login") {
        const bound = await client.query(
          "SELECT member_id FROM servinexa_email_bindings WHERE email=$1",
          [email],
        );
        const member =
          bound.rows[0] &&
          (await this.currentMember(client, bound.rows[0].member_id, email));
        eligible = !!member;
        memberId = member?.id ?? null;
      } else if (this.signup && this.allowedEmail(email)) {
        eligible =
          (
            await client.query(
              "SELECT id FROM customer_members WHERE lower(email)=$1 LIMIT 1",
              [email],
            )
          ).rows.length === 0;
      }
      await client.query(
        "DELETE FROM servinexa_email_challenges WHERE email_key=$1",
        [this.key("email:" + email)],
      );
      await client.query(
        `INSERT INTO servinexa_email_challenges(id,email_key,email,code_hash,purpose,member_id,eligible,expires_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          hash(challenge),
          this.key("email:" + email),
          email,
          this.key(challenge + ":" + code),
          purpose,
          memberId,
          eligible,
          now + 600,
        ],
      );
      return { busy: false, eligible };
    });
    if (issued.busy) throw limited();
    if (issued.eligible) {
      try {
        await this.delivery.send(email, code, source.language);
      } catch {
        await this.pool.query(
          "DELETE FROM servinexa_email_challenges WHERE id=$1",
          [hash(challenge)],
        );
        throw new ControlRejected(503, "EMAIL_SIGN_IN_UNAVAILABLE");
      }
    }
    await this.pool.query(
      "UPDATE servinexa_email_challenges SET ready=true WHERE id=$1",
      [hash(challenge)],
    );
    return { challenge_id: challenge, expires_in: 600, retry_after: 60 };
  }
  async redeem(
    source: { challenge_id: string; code: string },
    ip: string,
    actor?: ControlIdentity,
  ) {
    if (
      typeof source.challenge_id !== "string" ||
      typeof source.code !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(source.challenge_id) ||
      !/^[0-9]{8}$/.test(source.code)
    )
      throw new ControlRejected(422, "INVALID_EMAIL_REQUEST");
    const token = "svx_email_session_" + randomBytes(32).toString("base64url");
    const result = await this.transaction(async (client, now) => {
      const row = (
        await client.query(
          "SELECT * FROM servinexa_email_challenges WHERE id=$1 FOR UPDATE",
          [hash(source.challenge_id)],
        )
      ).rows[0] as Challenge | undefined;
      if (!(await this.budget(client, row?.email, ip, "attempt", now)))
        return "limited";
      if (!row || !row.ready || row.attempts >= 5 || row.expires_at <= now)
        return "rejected";
      if (actor) {
        await this.linkActor(client, actor, row.email);
        if (row.purpose !== "link" || row.member_id !== actor.actor_id.slice(7))
          return "rejected";
      } else if (row.purpose === "link") return "rejected";
      await client.query(
        "UPDATE servinexa_email_challenges SET attempts=attempts+1 WHERE id=$1",
        [row.id],
      );
      const expected = Buffer.from(row.code_hash, "hex");
      const actual = Buffer.from(
        this.key(source.challenge_id + ":" + source.code),
        "hex",
      );
      if (!timingSafeEqual(expected, actual) || !row.eligible)
        return "rejected";
      if (
        !actor &&
        (
          await client.query(
            "SELECT count(*)::int AS count FROM servinexa_email_sessions",
          )
        ).rows[0].count >= 10000
      )
        return "limited";
      // Delete and any binding/signup/session are committed atomically, never on a failed proof.
      await client.query("DELETE FROM servinexa_email_challenges WHERE id=$1", [
        row.id,
      ]);
      let memberId = row.member_id;
      if (actor) {
        const member = await this.linkActor(client, actor, row.email);
        const collision = await client.query(
          "SELECT member_id FROM servinexa_email_bindings WHERE email=$1 AND member_id<>$2",
          [row.email, member.id],
        );
        if (collision.rows.length) return "rejected";
        await client.query(
          `INSERT INTO servinexa_email_bindings(member_id,email,member_identity,created_at) VALUES($1,$2,$3,$4)
           ON CONFLICT(member_id) DO UPDATE SET email=excluded.email,member_identity=excluded.member_identity,created_at=excluded.created_at`,
          [member.id, row.email, member.identity, now],
        );
        return "linked";
      }
      if (row.purpose === "signup") {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))",
          [row.email],
        );
        if (
          !this.signup ||
          !this.allowedEmail(row.email) ||
          (
            await client.query(
              "SELECT id FROM customer_members WHERE lower(email)=$1 LIMIT 1",
              [row.email],
            )
          ).rows.length
        )
          return "rejected";
        const tenant = newId();
        memberId = newId();
        const identity = "servinexa.email|" + memberId;
        await client.query(
          "INSERT INTO customers(id,name) VALUES($1,'New workspace')",
          [tenant],
        );
        await client.query(
          `INSERT INTO customer_onboarding(customer_id,profile,status,revision,review_due_at,updated_at)
           VALUES($1,$2,'draft',1,NULL,$3)`,
          [
            tenant,
            JSON.stringify({
              name: "",
              country: "",
              registration_number: "",
              business_address: "",
              representative_name: "",
              representative_email: "",
              service_description: "",
            }),
            now,
          ],
        );
        await client.query(
          "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,$2,$3,'admin',$4,$5)",
          [memberId, tenant, row.email, identity, now],
        );
        await client.query(
          "INSERT INTO servinexa_email_bindings(member_id,email,member_identity,created_at) VALUES($1,$2,$3,$4)",
          [memberId, row.email, identity, now],
        );
        await client.query(
          `INSERT INTO customer_review_events(id,customer_id,action,actor,reason,created_at) VALUES($1,$2,'onboarding.registered.email',$3,'',$4)`,
          [newId(), tenant, "member." + memberId, now],
        );
      }
      if (!memberId || !(await this.currentMember(client, memberId, row.email)))
        return "rejected";
      await client.query(
        "INSERT INTO servinexa_email_sessions(token_hash,member_id,created_at,expires_at) VALUES($1,$2,$3,$4)",
        [hash(token), memberId, now, now + this.config.sessionSeconds],
      );
      return "issued";
    });
    if (result === "linked") return { linked: true as const };
    if (result === "issued") return { token };
    if (result === "limited") throw limited();
    throw denied();
  }
  private async sessionIdentity(
    proof: string,
    reader: Pick<Pool, "query"> = this.pool,
  ): Promise<ControlIdentity> {
    const row = (
      await reader.query(
        `SELECT s.expires_at,m.id,m.customer_id,m.role,m.identity,m.email
       FROM servinexa_email_sessions s JOIN servinexa_email_bindings b ON b.member_id=s.member_id
       JOIN customer_members m ON m.id=b.member_id
       WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>$2
       AND lower(m.email)=b.email AND m.identity=b.member_identity`,
        [proof, this.clock()],
      )
    ).rows[0];
    if (!row || !this.allowedMember(row))
      throw new ControlRejected(401, "AUTH_REQUIRED");
    return {
      actor_id: "member." + row.id,
      tenant_id: row.customer_id,
      role: row.role,
      development: false,
      production_allowed: false,
      session_expires_at: row.expires_at,
    };
  }
  async verify(token: string) {
    if (!emailSessionPattern.test(token))
      throw new ControlRejected(401, "AUTH_REQUIRED");
    const proof = hash(token);
    const actor = await this.sessionIdentity(proof);
    this.#proofs.set(actor, proof);
    return actor;
  }
  owns(actor: ControlIdentity) {
    return this.#proofs.has(actor);
  }
  async revalidate(actor: ControlIdentity, reader?: Pick<Pool, "query">) {
    const proof = this.#proofs.get(actor);
    if (!proof) throw new ControlRejected(401, "AUTH_REQUIRED");
    const current = await this.sessionIdentity(proof, reader);
    if (
      current.actor_id !== actor.actor_id ||
      current.tenant_id !== actor.tenant_id ||
      current.role !== actor.role ||
      current.session_expires_at !== actor.session_expires_at
    )
      throw new ControlRejected(401, "AUTH_REQUIRED");
  }
  async revoke(token: string) {
    await this.pool.query(
      "UPDATE servinexa_email_sessions SET revoked_at=$2 WHERE token_hash=$1",
      [hash(token), this.clock()],
    );
  }
}

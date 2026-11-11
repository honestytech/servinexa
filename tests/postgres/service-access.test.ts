import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { controlSystem } from "../control/support.js";
import {
  ServiceAccess,
  serviceAudience,
} from "../../apps/api/src/application/service-access.js";
import {
  serviceCredentialTokens,
  serviceTokenHash,
} from "../../apps/api/src/infrastructure/service-identity.js";
import { PostgresServiceAccessRepository } from "../../apps/api/src/infrastructure/service-access-repository.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../../apps/api/src/infrastructure/google-identity.js";
import {
  googleIssuer,
  PostgresGoogleAuthStore,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import { registerServiceAccess } from "../../apps/api/src/http/service-access.js";
import {
  provisionServiceAccessSchema,
  verifyServiceAccessSchema,
} from "../../apps/api/src/bootstrap/service-access-schema.js";

const id = () => randomBytes(16).toString("hex");
const config = {
  clientId: "synthetic-client.apps.googleusercontent.com",
  clientSecret: "synthetic-no-provider-secret",
  redirects: {
    customer: "https://example.test/studio",
    operator: "https://example.test/admin",
  },
  operatorSubjects: ["synthetic-operator"],
  operatorDomains: ["honestytech.cd"],
  sessionSeconds: 300,
};
describe("owned PostgreSQL service access and HTTP isolation", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let service: ServiceAccess, store: PostgresGoogleAuthStore;
  let identity: GoogleControlIdentity;
  let now = 1000;
  const providerRequest = vi.fn(async () => {
    throw new Error("Provider traffic forbidden");
  });
  beforeAll(async () => {
    fixture = await controlSystem();
    await fixture.pool.query(
      readFileSync("apps/api/migrations/auth/0001_google_sessions.sql", "utf8"),
    );
    await fixture.pool.query(
      readFileSync(
        "apps/api/migrations/service-access/0001_service_credentials.sql",
        "utf8",
      ),
    );
    store = new PostgresGoogleAuthStore(fixture.pool);
    identity = new GoogleControlIdentity(
      config,
      store,
      new GoogleOidcProvider(config, undefined, providerRequest),
      () => now,
    );
    fixture.control.options.identity = identity;
    service = new ServiceAccess(
      new PostgresServiceAccessRepository(fixture.pool, identity),
      identity,
      () => now,
      serviceCredentialTokens,
    );
    await registerServiceAccess(fixture.app, service);
    await fixture.app.ready();
  });
  afterAll(async () => {
    expect(providerRequest).not.toHaveBeenCalled();
    await fixture?.app.close();
    await fixture?.pool.end();
  });
  async function scope(environment: "sandbox" | "production" = "sandbox") {
    const tenant = id(),
      member = id(),
      application = id(),
      subject = "synthetic-" + id();
    await fixture.pool.query(
      "INSERT INTO customers(id,name) VALUES($1,'Synthetic workspace')",
      [tenant],
    );
    await fixture.pool.query(
      `INSERT INTO customer_members(id,customer_id,email,role,identity,created_at)
      VALUES($1,$2,$3,'admin',$4,$5)`,
      [
        member,
        tenant,
        member + "@gmail.com",
        googleIssuer + "|" + subject,
        now,
      ],
    );
    await fixture.pool.query(
      "INSERT INTO studio_applications(id,tenant_id,document) VALUES($1,$2,$3)",
      [
        application,
        tenant,
        JSON.stringify({
          id: application,
          tenant_id: tenant,
          name: "Synthetic only",
          description: "Not exposed to machine",
          status: "active",
          version: 1,
          created_at: now,
          environment,
        }),
      ],
    );
    const human = "svx_session_" + randomBytes(32).toString("base64url");
    await store.issue({
      token_hash: serviceTokenHash(human),
      member_id: member,
      subject,
      operator_domain: null,
      created_at: now,
      expires_at: now + 86400,
    });
    return { tenant, member, application, subject, human, environment };
  }
  const root = (application: string) =>
    "/control/api/service-access/apps/" + application + "/credentials";
  const metadata = (application: string, environment = "sandbox") =>
    "/control/service-api/apps/" +
    application +
    "/metadata?environment=" +
    environment;
  const request = (
    url: string,
    token: string,
    method: "GET" | "POST" | "PUT" | "DELETE" | "HEAD" = "GET",
    payload?: object,
  ) =>
    fixture.app.inject({
      url,
      method,
      headers: { authorization: "Bearer " + token },
      ...(payload ? { payload } : {}),
    });
  async function issue(
    owner: Awaited<ReturnType<typeof scope>>,
    ttl_seconds = 300,
  ) {
    const response = await request(
      root(owner.application),
      owner.human,
      "POST",
      {
        environment: owner.environment,
        audience: serviceAudience,
        ttl_seconds,
      },
    );
    expect(response.statusCode).toBe(200);
    return response.json() as {
      token: string;
      credential: { id: string; expires_at: number };
    };
  }
  it("persists hashed credentials across restart and returns only explicit safe metadata", async () => {
    const owner = await scope(),
      issued = await issue(owner);
    expect(identity.isCredential(issued.token)).toBe(true);
    const principal = await new PostgresServiceAccessRepository(
      fixture.pool,
      identity,
    ).read(serviceTokenHash(issued.token), owner.application, "sandbox", now);
    expect(principal?.identity).toMatchObject({
      kind: "service",
      actor_id: "service." + issued.credential.id,
      tenant_id: owner.tenant,
    });
    expect(principal?.identity).not.toHaveProperty("role");
    const content = await request(
      "/control/api/studio/apps",
      owner.human,
      "POST",
      {
        name: issued.token,
        description: "",
      },
    );
    expect(content.statusCode).toBe(422);
    expect(content.body).not.toContain(issued.token);
    const read = await request(metadata(owner.application), issued.token);
    expect(read.statusCode).toBe(200);
    expect(read.headers["cache-control"]).toBe("no-store");
    expect(read.json()).toEqual({
      application_id: owner.application,
      environment: "sandbox",
      status: "active",
      version: 1,
    });
    const restarted = new ServiceAccess(
      new PostgresServiceAccessRepository(fixture.pool, identity),
      identity,
      () => now,
      serviceCredentialTokens,
    );
    expect(
      await restarted.metadata(issued.token, owner.application, "sandbox"),
    ).toEqual(read.json());
    const stored = await fixture.pool.query(
      "SELECT * FROM servinexa_service_credentials WHERE id=$1",
      [issued.credential.id],
    );
    expect(stored.rows[0].token_hash).toBe(serviceTokenHash(issued.token));
    const listed = await request(
      root(owner.application) + "?environment=sandbox",
      owner.human,
    );
    const audit = await fixture.pool.query(
      "SELECT * FROM servinexa_service_audit WHERE credential_id=$1",
      [issued.credential.id],
    );
    for (const value of [
      listed.body,
      JSON.stringify(stored.rows),
      JSON.stringify(audit.rows),
    ]) {
      expect(value).not.toContain(issued.token);
      expect(value).not.toContain(owner.human);
      expect(value).not.toContain(owner.subject);
    }
    expect(listed.body).not.toContain("token_hash");
    expect(listed.body).not.toContain("owner_identity_hash");
    expect(JSON.stringify(audit.rows)).not.toContain("token_hash");
    expect(audit.rows).toMatchObject([
      { action: "issued", owner_member_id: owner.member },
    ]);
  });
  it("rejects cross-tenant/app/environment scope and does not infer a missing environment", async () => {
    const owner = await scope(),
      foreign = await scope(),
      issued = await issue(owner);
    expect(
      (await request(metadata(foreign.application), issued.token)).statusCode,
    ).toBe(401);
    expect(
      (await request(metadata(owner.application, "production"), issued.token))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await request(
          root(foreign.application) + "?environment=sandbox",
          owner.human,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request(root(foreign.application), owner.human, "POST", {
          environment: "sandbox",
          audience: serviceAudience,
          ttl_seconds: 300,
        })
      ).statusCode,
    ).toBe(404);
    const sameTenantApp = id();
    await fixture.pool.query(
      `INSERT INTO studio_applications(id,tenant_id,document)
      SELECT $1::text,tenant_id,jsonb_set(document::jsonb,'{id}',to_jsonb($1::text))::text
      FROM studio_applications WHERE id=$2`,
      [sameTenantApp, owner.application],
    );
    expect(
      (await request(metadata(sameTenantApp), issued.token)).statusCode,
    ).toBe(401);
    expect(
      (await request(metadata(owner.application).split("?")[0]!, issued.token))
        .statusCode,
    ).toBe(422);
    expect(
      (
        await request(
          metadata(owner.application) + "&tenant_id=" + foreign.tenant,
          issued.token,
        )
      ).statusCode,
    ).toBe(422);
    await fixture.pool.query(
      `UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{environment}','"production"')::text WHERE id=$1`,
      [owner.application],
    );
    expect(
      (await request(metadata(owner.application), issued.token)).statusCode,
    ).toBe(401);
  });
  it("expires exactly at the boundary, supports explicit rotation and idempotent audited revocation", async () => {
    const owner = await scope(),
      first = await issue(owner),
      replacement = await issue(owner, 600);
    now = first.credential.expires_at;
    expect(
      (await request(metadata(owner.application), first.token)).statusCode,
    ).toBe(401);
    expect(
      (await request(metadata(owner.application), replacement.token))
        .statusCode,
    ).toBe(200);
    const revokeUrl =
      root(owner.application) + "/" + replacement.credential.id + "/revoke";
    for (let attempt = 0; attempt < 2; attempt++)
      expect(
        (
          await request(revokeUrl, owner.human, "POST", {
            environment: "sandbox",
          })
        ).statusCode,
      ).toBe(200);
    expect(
      (await request(metadata(owner.application), replacement.token))
        .statusCode,
    ).toBe(401);
    const audit = await fixture.pool.query(
      "SELECT action FROM servinexa_service_audit WHERE credential_id=$1 ORDER BY action",
      [replacement.credential.id],
    );
    expect(audit.rows).toEqual([{ action: "issued" }, { action: "revoked" }]);
    await expect(
      fixture.pool.query(
        "DELETE FROM servinexa_service_audit WHERE credential_id=$1",
        [replacement.credential.id],
      ),
    ).rejects.toThrow("immutable");
  });
  it("rechecks owner membership, role, bound subject and human logout without granting machine lifecycle permissions", async () => {
    const owner = await scope(),
      issued = await issue(owner);
    for (const role of ["editor", "viewer"]) {
      await fixture.pool.query(
        "UPDATE customer_members SET role=$2 WHERE id=$1",
        [owner.member, role],
      );
      expect(
        (await request(metadata(owner.application), issued.token)).statusCode,
      ).toBe(401);
      expect(
        (
          await request(root(owner.application), owner.human, "POST", {
            environment: "sandbox",
            audience: serviceAudience,
            ttl_seconds: 300,
          })
        ).statusCode,
      ).toBe(403);
    }
    await fixture.pool.query(
      "UPDATE customer_members SET role='admin',identity=$2 WHERE id=$1",
      [owner.member, googleIssuer + "|different-synthetic-subject"],
    );
    expect(
      (await request(metadata(owner.application), issued.token)).statusCode,
    ).toBe(401);
    await fixture.pool.query(
      "UPDATE customer_members SET identity=$2 WHERE id=$1",
      [owner.member, googleIssuer + "|" + owner.subject],
    );
    await identity.revoke(owner.human);
    expect(
      (
        await request(
          root(owner.application) + "?environment=sandbox",
          owner.human,
        )
      ).statusCode,
    ).toBe(401);
    // Owner logout is not credential revocation; current membership still controls the issued grant.
    expect(
      (await request(metadata(owner.application), issued.token)).statusCode,
    ).toBe(200);
    await fixture.pool.query("DELETE FROM customer_members WHERE id=$1", [
      owner.member,
    ]);
    expect(
      (await request(metadata(owner.application), issued.token)).statusCode,
    ).toBe(401);
    expect(
      (
        await fixture.pool.query(
          "SELECT id FROM servinexa_service_credentials WHERE id=$1",
          [issued.credential.id],
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await fixture.pool.query(
          "SELECT action FROM servinexa_service_audit WHERE credential_id=$1",
          [issued.credential.id],
        )
      ).rows,
    ).toEqual([{ action: "issued" }]);
  });
  it("never promotes machine tokens into human control, secret reads, writes, members, approvals, billing or Runtime", async () => {
    const owner = await scope(),
      issued = await issue(owner);
    const paths: ["GET" | "POST" | "DELETE" | "HEAD", string][] = [
      ["GET", "/control/api/platform/me"],
      ["GET", "/control/api/studio/apps"],
      [
        "GET",
        "/control/api/connect/apps/" + owner.application + "/integrations",
      ],
      ["POST", "/control/api/studio/apps"],
      ["POST", "/control/api/studio/apps/" + owner.application + "/versions"],
      ["GET", "/control/api/platform/onboarding"],
      ["POST", "/control/api/platform/members"],
      ["GET", "/control/api/billing/config"],
      [
        "POST",
        "/control/api/platform/tenants/" + owner.tenant + "/onboarding/review",
      ],
      ["POST", "/api/conversations"],
      ["GET", root(owner.application) + "?environment=sandbox"],
      ["POST", root(owner.application)],
      ["POST", metadata(owner.application)],
      ["DELETE", metadata(owner.application)],
      ["HEAD", metadata(owner.application)],
    ];
    for (const [method, url] of paths) {
      const response = await request(url, issued.token, method);
      expect(response.statusCode, method + " " + url).toBeGreaterThanOrEqual(
        400,
      );
      expect(response.body).not.toContain(issued.token);
    }
    expect(
      (await request(metadata(owner.application), owner.human)).statusCode,
    ).toBe(401);
    const operator = "svx_session_" + randomBytes(32).toString("base64url");
    await store.issue({
      token_hash: serviceTokenHash(operator),
      member_id: null,
      subject: "synthetic-operator",
      operator_domain: "honestytech.cd",
      created_at: now,
      expires_at: now + 300,
    });
    expect(
      (
        await request(root(owner.application), operator, "POST", {
          environment: "sandbox",
          audience: serviceAudience,
          ttl_seconds: 300,
        })
      ).statusCode,
    ).toBe(403);
  });
  it("bounds concurrent issuance, storage and audit without deleting historical evidence", async () => {
    const owner = await scope();
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () =>
        request(root(owner.application), owner.human, "POST", {
          environment: "sandbox",
          audience: serviceAudience,
          ttl_seconds: 300,
        }),
      ),
    );
    expect(attempts.filter((r) => r.statusCode === 200)).toHaveLength(10);
    expect(attempts.filter((r) => r.statusCode === 429)).toHaveLength(2);
    const counts = await fixture.pool.query(
      `SELECT (SELECT count(*)::int FROM servinexa_service_credentials WHERE tenant_id=$1) credentials,
      (SELECT count(*)::int FROM servinexa_service_audit WHERE tenant_id=$1) audit`,
      [owner.tenant],
    );
    expect(counts.rows).toEqual([{ credentials: 10, audit: 10 }]);
    const foreign = await scope();
    const credential = attempts
      .find((r) => r.statusCode === 200)!
      .json().credential;
    expect(
      (
        await request(
          root(owner.application) + "/" + credential.id + "/revoke",
          foreign.human,
          "POST",
          { environment: "sandbox" },
        )
      ).statusCode,
    ).toBe(404);
  });
  it("preserves legacy Production default and requires explicit audience and exact request shapes", async () => {
    const owner = await scope("production");
    await fixture.pool.query(
      "UPDATE studio_applications SET document=(document::jsonb-'environment')::text WHERE id=$1",
      [owner.application],
    );
    const issued = await issue(owner);
    expect(
      (await request(metadata(owner.application, "production"), issued.token))
        .statusCode,
    ).toBe(200);
    for (const payload of [
      { environment: "production", audience: "*", ttl_seconds: 300 },
      {
        environment: "production",
        audience: serviceAudience,
        ttl_seconds: 86401,
      },
      {
        environment: "production",
        audience: serviceAudience,
        ttl_seconds: 300,
        tenant_id: "ignored",
      },
      {
        environment: "production",
        audience: serviceAudience,
        ttl_seconds: 300,
        role: "admin",
      },
      { environment: "production", ttl_seconds: 300 },
    ]) {
      expect(
        (await request(root(owner.application), owner.human, "POST", payload))
          .statusCode,
      ).toBe(422);
    }
    const listed = await request(
      root(owner.application) + "?environment=production",
      owner.human,
    );
    expect(listed.json().items).toHaveLength(1);
  });
  it("fails closed at historical storage/audit caps and preserves reserved revocation capacity", async () => {
    const storedOwner = await scope();
    await fixture.pool.query(
      `INSERT INTO servinexa_service_credentials
      (id,tenant_id,application_id,owner_member_id,owner_identity_hash,environment,audience,token_hash,created_at,expires_at)
      SELECT md5($1::text||g::text),$1,$2,$3,$4,'sandbox',$5,
      encode(sha256(convert_to($1::text||g::text,'UTF8')),'hex'),$6::double precision-600,$6::double precision-300
      FROM generate_series(1,100) g`,
      [
        storedOwner.tenant,
        storedOwner.application,
        storedOwner.member,
        serviceTokenHash(googleIssuer + "|" + storedOwner.subject),
        serviceAudience,
        now,
      ],
    );
    expect(
      (
        await request(
          root(storedOwner.application),
          storedOwner.human,
          "POST",
          {
            environment: "sandbox",
            audience: serviceAudience,
            ttl_seconds: 300,
          },
        )
      ).statusCode,
    ).toBe(429);
    const auditOwner = await scope(),
      issued = await issue(auditOwner);
    await fixture.pool.query(
      `INSERT INTO servinexa_service_audit
      (tenant_id,credential_id,application_id,owner_member_id,environment,action,created_at)
      SELECT $1::text,md5($1::text||g::text),$2,$3,'sandbox','issued',$4
      FROM generate_series(1,198) g`,
      [auditOwner.tenant, auditOwner.application, auditOwner.member, now],
    );
    expect(
      (
        await request(root(auditOwner.application), auditOwner.human, "POST", {
          environment: "sandbox",
          audience: serviceAudience,
          ttl_seconds: 300,
        })
      ).statusCode,
    ).toBe(429);
    const url =
      root(auditOwner.application) + "/" + issued.credential.id + "/revoke";
    for (let attempt = 0; attempt < 2; attempt++)
      expect(
        (
          await request(url, auditOwner.human, "POST", {
            environment: "sandbox",
          })
        ).statusCode,
      ).toBe(200);
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS total FROM servinexa_service_audit WHERE tenant_id=$1",
          [auditOwner.tenant],
        )
      ).rows,
    ).toEqual([{ total: 200 }]);
  });
  it("guards additive schema provisioning, immutable metadata and exact digest verification", async () => {
    await expect(provisionServiceAccessSchema(fixture.pool)).rejects.toThrow(
      "dedicated",
    );
    const url = process.env.SERVINEXA_DEMO_TEST_DATABASE_URL!;
    if (
      !/^postgresql:\/\/servinexa_demo@127\.0\.0\.1:\d+\/servinexa_demo$/.test(
        url,
      )
    )
      throw new Error("Owned fixture database required");
    const schema = "service_access_" + id();
    const admin = new Pool({ connectionString: url, ssl: false });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new Pool({
      connectionString: url,
      ssl: false,
      options: "-csearch_path=" + schema,
    });
    try {
      await pool.query(`CREATE TABLE customers(id varchar(64) PRIMARY KEY);
        CREATE TABLE customer_members(id varchar(32) PRIMARY KEY);`);
      await pool.query(
        readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
      );
      await expect(verifyServiceAccessSchema(pool)).rejects.toThrow();
      await provisionServiceAccessSchema(pool);
      await verifyServiceAccessSchema(pool);
      await provisionServiceAccessSchema(pool);
      await expect(
        pool.query(
          "UPDATE servinexa_service_access_metadata SET digest='changed'",
        ),
      ).rejects.toThrow("immutable");
      await pool.query(
        "ALTER TABLE servinexa_service_access_metadata DISABLE TRIGGER servinexa_service_access_metadata_immutable",
      );
      await pool.query(
        "UPDATE servinexa_service_access_metadata SET digest='fixture-mismatch'",
      );
      await expect(provisionServiceAccessSchema(pool)).rejects.toThrow(
        "provisioning",
      );
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { poolFor } from "./support.js";
import { PostgresPlatformRepository } from "../../apps/api/src/infrastructure/platform-repository.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import {
  chmod,
  lstat,
  readFile,
  readdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../../apps/api/src/app.js";
import { localPlatform } from "../../apps/api/src/infrastructure/local-platform.js";
import { LocalDocumentFiles } from "../../apps/api/src/infrastructure/local-document-files.js";
import { PostgresPrivateDocuments } from "../../apps/api/src/infrastructure/private-documents.js";

describe("platform lifecycle on actual PostgreSQL", () => {
  let s: Awaited<ReturnType<typeof controlSystem>>;
  const profile = {
    name: "Fixture business",
    country: "CD",
    registration_number: "fixture-registration",
    business_address: "Fixture address",
    representative_name: "Fixture representative",
    representative_email: "fixture@example.test",
    service_description: "Fixture local experience",
  };
  beforeAll(async () => {
    s = await controlSystem();
    await s.app.ready();
    await s.pool.query(
      "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES('default',$1,'draft',1,1)",
      [JSON.stringify(profile)],
    );
  });
  afterAll(async () => {
    await s?.app.close();
    await s?.pool.end();
  });
  const request = (
    url: string,
    actor: keyof typeof CONTROL_TOKENS = "admin",
    payload?: object,
    method = payload ? "POST" : "GET",
  ) =>
    s.app.inject({
      url: "/control/api/platform" + url,
      method: method as "GET" | "POST" | "PUT",
      headers: { authorization: "Bearer " + CONTROL_TOKENS[actor] },
      ...(payload ? { payload } : {}),
    });
  it("requires tenant publisher roles and preserves profile CAS and missing-document gates", async () => {
    expect((await request("/onboarding", "operator")).statusCode).toBe(403);
    expect(
      (await request("/onboarding", "viewer", { profile, revision: 1 }, "PUT"))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await request(
          "/onboarding",
          "admin",
          { profile: { ...profile, extra: "not allowed" }, revision: 1 },
          "PUT",
        )
      ).statusCode,
    ).toBe(422);
    expect(
      (await request("/onboarding", "admin", { profile, revision: 1 }, "PUT"))
        .statusCode,
    ).toBe(200);
    expect(
      (await request("/onboarding", "admin", { profile, revision: 1 }, "PUT"))
        .statusCode,
    ).toBe(409);
    expect(
      (await request("/onboarding/submit", "admin", { revision: 2 })).json(),
    ).toEqual({ error: "DOCUMENTS_REQUIRED" });
    expect(
      (
        await s.pool.query(
          "SELECT revision,status FROM customer_onboarding WHERE customer_id='default'",
        )
      ).rows,
    ).toEqual([{ revision: 2, status: "draft" }]);
  });
  it("retains submission locks, operator transitions and document/review expiration bounds", async () => {
    const now = s.platform.clock();
    for (const [index, category] of [
      "business_registration",
      "representative_authorization",
    ].entries())
      await s.pool.query(
        `INSERT INTO customer_documents(id,customer_id,category,content_type,object_key,size,sha256,expires_at,retention_until,uploaded_by,created_at)
        VALUES($1,'default',$2,'application/pdf',$3,1,$4,$5,$6,'fixture',1)`,
        [
          (index + 1).toString().repeat(32),
          category,
          "fixture/" + category,
          "0".repeat(64),
          now + 1000,
          now + 2000,
        ],
      );
    expect(
      (await request("/onboarding/submit", "admin", { revision: 2 }))
        .statusCode,
    ).toBe(200);
    expect(
      (await request("/onboarding", "admin", { profile, revision: 3 }, "PUT"))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await request("/tenants/default/review", "admin", {
          revision: 3,
          status: "under_review",
          reason: "Fixture review",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await request("/tenants/default/review", "operator", {
          revision: 3,
          status: "approved",
          reason: "Skipped review",
          review_due_at: now + 9999,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await request("/tenants/default/review", "operator", {
          revision: 3,
          status: "under_review",
          reason: "Fixture review",
        })
      ).statusCode,
    ).toBe(200);
    const approved = await request("/tenants/default/review", "operator", {
      revision: 4,
      status: "approved",
      reason: "Fixture checked metadata",
      review_due_at: now + 9999,
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      approval_mode: "external",
      status: "approved",
      revision: 5,
      review_due_at: now + 1000,
      production_allowed: false,
    });
    expect(approved.json().workspace_approval).toBeUndefined();
    expect(
      (await request("/tenants/default/onboarding", "outsider")).statusCode,
    ).toBe(403);
    const events = (
      await s.pool.query(
        "SELECT action FROM customer_review_events WHERE customer_id='default' ORDER BY created_at,id",
      )
    ).rows;
    expect(events.map((row) => row.action)).toContain("onboarding.approved");
  });
  it("binds invited identities once across independent connections and rechecks database roles", async () => {
    const id = "b".repeat(32);
    await s.pool.query(
      "INSERT INTO customer_members(id,customer_id,email,role,created_at) VALUES($1,'default','invited@example.test','viewer',1)",
      [id],
    );
    const otherPool = poolFor(s.schema),
      other = new PostgresPlatformRepository(otherPool, s.platform.clock, () =>
        "c".repeat(32),
      );
    try {
      const results = await Promise.all([
        s.platform.repository.membership(
          "https://fixture.test",
          "first",
          "INVITED@example.test",
        ),
        other.membership(
          "https://fixture.test",
          "second",
          "invited@example.test",
        ),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const identity = (
        await s.pool.query(
          "SELECT identity FROM customer_members WHERE id=$1",
          [id],
        )
      ).rows[0].identity as string;
      await s.pool.query(
        "UPDATE customer_members SET role='editor' WHERE id=$1",
        [id],
      );
      expect(
        await other.membership(
          "https://fixture.test",
          identity.split("|")[1]!,
          "invited@example.test",
        ),
      ).toMatchObject({ tenant_id: "default", role: "editor" });
      expect(
        await other.membership(
          "https://fixture.test",
          "uninvited",
          "other@example.test",
        ),
      ).toBeUndefined();
    } finally {
      await otherPool.end();
    }
    expect((await request("/members", "viewer")).json()).toMatchObject({
      items: [{ id, role: "editor" }],
    });
  });
  it("keeps TypeScript-only disposable bootstrap columns and Runtime constraints equivalent to Alembic", async () => {
    const schema = "test_phase2_" + s.control.options.newId();
    await s.pool.query(`CREATE SCHEMA "${schema}"`);
    const pool = poolFor(schema);
    try {
      await pool.query(readFileSync("tests/control/bootstrap.sql", "utf8"));
      const tables = [
        "customers",
        "runtime_conversations",
        "runtime_invocations",
        "runtime_confirmations",
        "runtime_turns",
        "customer_onboarding",
        "customer_documents",
        "customer_review_events",
        "customer_members",
      ];
      const columns = (schema: string) =>
        s.pool.query(
          `SELECT table_name,column_name,data_type,character_maximum_length,is_nullable
        FROM information_schema.columns WHERE table_schema=$1 AND table_name=ANY($2::text[]) ORDER BY table_name,column_name`,
          [schema, tables],
        );
      expect((await columns(schema)).rows).toEqual(
        (await columns(s.schema)).rows,
      );
      const constraints = async (name: string) =>
        (
          await s.pool.query(
            `SELECT c.conname,pg_get_constraintdef(c.oid) definition FROM pg_constraint c
        JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=$1 AND t.relname LIKE 'runtime_%' ORDER BY c.conname`,
            [name],
          )
        ).rows.map((row) => ({
          name: row.conname,
          definition: String(row.definition).replaceAll(name + ".", ""),
        }));
      expect(await constraints(schema)).toEqual(await constraints(s.schema));
    } finally {
      await pool.end();
      await s.pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    }
  });
  it("audits approved invitations, prevents cross-tenant changes and protects the last administrator", async () => {
    const invite = (
      email: string,
      role: string,
      token = CONTROL_TOKENS.admin,
    ) =>
      s.app.inject({
        method: "POST",
        url: "/control/api/platform/members",
        headers: { authorization: "Bearer " + token },
        payload: { email, role },
      });
    expect(
      (await invite("denied@example.test", "viewer", CONTROL_TOKENS.viewer))
        .statusCode,
    ).toBe(403);
    const created = await invite("admin@example.test", "admin");
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json<{ id: string }>().id;
    expect(created.json()).toMatchObject({
      invitation_delivery_enabled: false,
      production_allowed: false,
    });
    expect((await invite("admin@example.test", "admin")).statusCode).toBe(409);
    expect(
      (
        await s.app.inject({
          method: "PUT",
          url: "/control/api/platform/members/" + id,
          headers: { authorization: "Bearer " + CONTROL_TOKENS.outsider },
          payload: { role: "viewer" },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await s.app.inject({
          method: "DELETE",
          url: "/control/api/platform/members/" + id,
          headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
        })
      ).json(),
    ).toEqual({ error: "LAST_ADMIN_REQUIRED" });
    const row = (
      await s.pool.query(
        "SELECT identity,token_hash FROM customer_members WHERE id=$1",
        [id],
      )
    ).rows[0];
    expect(row).toEqual({ identity: null, token_hash: null });
    await s.pool.query(
      "UPDATE customer_onboarding SET status='suspended' WHERE customer_id='default'",
    );
    expect((await invite("suspended@example.test", "viewer")).json()).toEqual({
      error: "APPROVAL_REQUIRED",
    });
  });

  describe("private local document files", () => {
    let local: Awaited<ReturnType<typeof controlSystem>>;
    let files: LocalDocumentFiles;
    let documents: PostgresPrivateDocuments;
    let directory: string;
    let now: number;
    let failAudit = false;
    const bytes = Buffer.from("%PDF-1.7\nPrivate local fixture\n%%EOF");
    const upload = (
      revision: number,
      category = "business_registration",
      actor: keyof typeof CONTROL_TOKENS = "admin",
      payload = bytes,
    ) =>
      local.app.inject({
        method: "POST",
        url: `/control/api/platform/onboarding/documents?revision=${revision}&category=${category}`,
        headers: {
          authorization: "Bearer " + CONTROL_TOKENS[actor],
          "content-type": "application/pdf",
        },
        payload,
      });
    const snapshot = () =>
      local.app.inject({
        method: "GET",
        url: "/control/api/platform/onboarding",
        headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
      });
    beforeAll(async () => {
      local = await controlSystem();
      await local.app.close();
      directory = mkdtempSync(
        path.join(tmpdir(), "servinexa-local-document-test-"),
      );
      files = new LocalDocumentFiles(directory);
      now = local.control.options.clock();
      documents = new PostgresPrivateDocuments(
        local.pool,
        local.key,
        () => now,
        () => (failAudit ? "0".repeat(32) : local.control.options.newId()),
        30,
        async (actor) => {
          if (!actor.development)
            throw new Error("Development identity required");
        },
        files,
      );
      const services = localPlatform(
        local.control,
        local.pool,
        local.key,
        new Map(),
        undefined,
        undefined,
        undefined,
        undefined,
        { documents, exists: (id) => files.has(id) },
      );
      local.platform = services.platform;
      local.app = createApp(local.control, services);
      await local.app.ready();
      await local.pool.query(
        "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES('default',$1,'draft',1,1)",
        [JSON.stringify(profile)],
      );
    });
    beforeEach(async () => {
      failAudit = false;
      now = local.control.options.clock();
      await local.pool.query(
        "DELETE FROM customer_documents WHERE customer_id='default'",
      );
      await local.pool.query(
        "DELETE FROM customer_review_events WHERE customer_id='default'",
      );
      await local.pool.query(
        "UPDATE customer_onboarding SET status='draft',revision=1 WHERE customer_id='default'",
      );
      await documents.purge();
    });
    afterAll(async () => {
      await local?.app.close();
      await local?.pool.end();
      if (directory) rmSync(directory, { recursive: true, force: true });
    });
    it("stores only encrypted owner-only files and serves original bytes through scoped authenticated downloads", async () => {
      const result = await upload(1);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.json()).toMatchObject({
        documents_configured: true,
        production_configured: false,
        production_allowed: false,
        documents: [{ stored: true }],
      });
      const id = result.json().documents[0].id as string;
      const filename = path.join(directory, id + ".encrypted");
      expect((await lstat(directory)).mode & 0o777).toBe(0o700);
      expect((await lstat(filename)).mode & 0o777).toBe(0o600);
      const ciphertext = await readFile(filename);
      expect(ciphertext.includes(bytes)).toBe(false);
      expect(ciphertext.length).toBe(bytes.length + 28);
      expect(
        (
          await local.pool.query(
            "SELECT to_regclass('servinexa_private_documents') name",
          )
        ).rows[0].name,
      ).toBeNull();
      const url = "/control/api/platform/tenants/default/documents/" + id;
      expect((await local.app.inject({ method: "GET", url })).statusCode).toBe(
        401,
      );
      expect(
        (
          await local.app.inject({
            method: "GET",
            url,
            headers: { authorization: "Bearer " + CONTROL_TOKENS.outsider },
          })
        ).statusCode,
      ).toBe(403);
      for (const actor of ["admin", "operator"] as const) {
        const downloaded = await local.app.inject({
          method: "GET",
          url,
          headers: { authorization: "Bearer " + CONTROL_TOKENS[actor] },
        });
        expect(downloaded.statusCode, downloaded.body).toBe(200);
        expect(downloaded.rawPayload).toEqual(bytes);
        expect(downloaded.headers["content-disposition"]).toContain(
          "attachment;",
        );
        expect(downloaded.headers["cache-control"]).toContain("no-store");
      }
    });
    it("rejects invalid and stale uploads and removes file writes when the database transaction rolls back", async () => {
      expect((await upload(1, undefined, "viewer")).statusCode).toBe(403);
      expect(
        (await upload(1, undefined, "admin", Buffer.from("not a PDF")))
          .statusCode,
      ).toBe(422);
      expect(await readdir(directory)).toEqual([]);
      await local.pool.query(
        "INSERT INTO customer_review_events(id,customer_id,action,actor,reason,created_at) VALUES($1,'default','fixture','fixture','',1)",
        ["0".repeat(32)],
      );
      failAudit = true;
      expect((await upload(1)).statusCode).toBeGreaterThanOrEqual(500);
      expect(await readdir(directory)).toEqual([]);
      expect((await snapshot()).json()).toMatchObject({
        revision: 1,
        documents: [],
      });
      failAudit = false;
      expect((await upload(1)).statusCode).toBe(200);
      expect((await upload(1)).statusCode).toBe(409);
      expect(await readdir(directory)).toHaveLength(1);
    });
    it("blocks submission with a missing file and cleans deleted, expired and orphaned encrypted payloads", async () => {
      expect((await upload(1)).statusCode).toBe(200);
      const uploaded = await upload(2, "representative_authorization");
      expect(uploaded.statusCode).toBe(200);
      const [first, second] = uploaded.json().documents as [
        { id: string },
        { id: string },
      ];
      await unlink(path.join(directory, first.id + ".encrypted"));
      expect(
        (await snapshot())
          .json()
          .documents.find((doc: { id: string }) => doc.id === first.id),
      ).toMatchObject({ stored: false });
      const submitted = await local.app.inject({
        method: "POST",
        url: "/control/api/platform/onboarding/submit",
        headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
        payload: { revision: 3 },
      });
      expect(submitted.json()).toEqual({ error: "DOCUMENTS_REQUIRED" });
      const removed = await local.app.inject({
        method: "DELETE",
        url:
          "/control/api/platform/onboarding/documents/" +
          second.id +
          "?revision=3",
        headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
      });
      expect(removed.statusCode).toBe(200);
      expect(await files.has(second.id)).toBe(false);
      expect((await upload(4)).statusCode).toBe(200);
      await files.write("f".repeat(32), Buffer.alloc(40, 1));
      await documents.purge();
      expect(await files.has("f".repeat(32))).toBe(false);
      expect(await readdir(directory)).toHaveLength(1);
      now += 31 * 86400;
      await documents.purge();
      expect(await readdir(directory)).toEqual([]);
      expect(
        (await snapshot())
          .json()
          .documents.every((doc: { stored: boolean }) => !doc.stored),
      ).toBe(true);
    });
    it("refuses symlink reads, path traversal, public directories and production composition", async () => {
      const uploaded = await upload(1);
      expect(uploaded.statusCode).toBe(200);
      const id = uploaded.json().documents[0].id as string;
      const filename = path.join(directory, id + ".encrypted");
      const secret = path.join(directory, "not-an-upload.pdf");
      await writeFile(secret, "must never be served", { mode: 0o600 });
      await unlink(filename);
      await symlink(secret, filename);
      expect(await files.has(id)).toBe(false);
      await expect(files.read("../not-an-upload.pdf")).rejects.toThrow(
        "Invalid local document identifier",
      );
      const downloaded = await local.app.inject({
        method: "GET",
        url: "/control/api/platform/onboarding/documents/" + id,
        headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
      });
      expect(downloaded.statusCode).toBeGreaterThanOrEqual(500);
      expect(downloaded.body).not.toContain("must never be served");
      await chmod(directory, 0o755);
      expect(() => new LocalDocumentFiles(directory)).toThrow(
        "private local document directory",
      );
      await chmod(directory, 0o700);
      const previous = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = "production";
        expect(() => new LocalDocumentFiles(directory)).toThrow(
          "forbidden in production",
        );
        expect(
          () =>
            new PostgresPrivateDocuments(
              local.pool,
              local.key,
              () => now,
              local.control.options.newId,
              30,
              async () => undefined,
              files,
            ),
        ).toThrow("forbidden in production");
      } finally {
        if (previous === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previous;
      }
    });
  });
});

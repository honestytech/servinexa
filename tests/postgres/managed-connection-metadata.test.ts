import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type ExperienceDocument,
  type ManagedConnectionChange,
  type StudioVersion,
} from "@servinexa/contracts";
import { ManagedConnections } from "../../apps/api/src/application/managed-connections.js";
import { ManagedConnectionCredentials } from "../../apps/api/src/infrastructure/managed-connection-credentials.js";
import { provisionManagedConnectionReads } from "../../apps/api/src/infrastructure/managed-connection-read-schema.js";
import { installManagedConnectionReads } from "../control/managed-connection-schema.js";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { createApp } from "../../apps/api/src/app.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

it("provisions sparse legacy metadata without granting contract authority and checks every repository host's startup/readiness", async () => {
  const system = await controlSystem({ managedReadSchema: false });
  cleanup.push(async () => {
    await system.app.close();
    await system.pool.end();
  });
  await expect(system.app.ready()).rejects.toThrow("servinexa_managed_connection_reads_metadata");
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const app = await system.control.createApplication(actor, "Legacy metadata", "");
  const original = '{"immutable":"legacy metadata without authored contracts"}';
  await system.pool.query("INSERT INTO studio_drafts VALUES('legacy-draft',$1,'{}')", [app.id]);
  await system.pool.query("INSERT INTO studio_versions VALUES('legacy-version',$1,$2,1,'legacy-draft')", [app.id, original]);
  await installManagedConnectionReads(system.pool);
  expect((await system.pool.query("SELECT * FROM studio_capability_contracts")).rows).toEqual([]);
  expect((await system.pool.query("SELECT document FROM studio_versions WHERE id='legacy-version'")).rows[0].document).toBe(original);
  const host = createApp(system.control);
  cleanup.unshift(() => host.close());
  host.get("/ready", async () => ({status: "ok"}));
  expect((await host.inject("/ready")).statusCode).toBe(200);
  await system.pool.query("ALTER TABLE servinexa_managed_connection_reads_metadata RENAME TO owned_retained_read_marker");
  expect((await host.inject("/ready")).statusCode).toBe(503);
  await system.pool.query("CREATE TABLE servinexa_managed_connection_reads_metadata(digest text)");
  await system.pool.query("INSERT INTO servinexa_managed_connection_reads_metadata VALUES($1)", ["0".repeat(64)]);
  expect((await host.inject("/ready")).statusCode).toBe(503);
  await expect(installManagedConnectionReads(system.pool)).rejects.toThrow("schema mismatch");
  await system.pool.query("DROP TABLE servinexa_managed_connection_reads_metadata");
  await system.pool.query("ALTER TABLE owned_retained_read_marker RENAME TO servinexa_managed_connection_reads_metadata");
  expect((await host.inject("/ready")).statusCode).toBe(200);
});

it("rolls back explicit backfill on malformed authored capabilities without manufacturing readiness", async () => {
  const system = await controlSystem({ managedReadSchema: false });
  cleanup.push(async () => {
    await system.app.close();
    await system.pool.end();
  });
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const app = await system.control.createApplication(actor, "Malformed legacy content", "");
  const original = JSON.stringify({id: "legacy-draft", capabilities: '{"invalid":"not a capability collection"}'});
  await system.pool.query("INSERT INTO studio_drafts VALUES('legacy-draft',$1,$2)", [app.id, original]);
  await expect(installManagedConnectionReads(system.pool)).rejects.toThrow();
  expect((await system.pool.query("SELECT to_regclass('servinexa_managed_connection_reads_metadata') AS name")).rows[0].name).toBeNull();
  expect((await system.pool.query("SELECT document FROM studio_drafts WHERE id='legacy-draft'")).rows[0].document).toBe(original);
});

it("backfills lossless legacy contracts before readiness without rewriting NUL or large-number content", async () => {
  const system = await controlSystem({ managedReadSchema: false });
  cleanup.push(async () => {
    await system.app.close();
    await system.pool.end();
  });
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const app = await system.control.createApplication(
    actor,
    "Lossless metadata",
    "",
  );
  const document = JSON.parse(
    readFileSync("demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const capabilities = (parseJson(document.capabilities) as unknown[]).map(
    parseCapability,
  );
  const capability = capabilities.find(
    (item) => item.id === "rent.tenant.leases",
  )!;
  capability.description = "Authored NUL \0 stays in authored text";
  capability.inputs.properties.nul_value = {
    type: "string",
    maxLength: 64,
    enum: ["nul\0value"],
  };
  capability.inputs.properties.large_reference = {
    type: "integer",
    minimum: 0,
    maximum: 900719925474099312345n,
    enum: [900719925474099312345n],
  };
  document.capabilities = canonicalJson(capabilities);
  const normalized = system.control.document(document);
  const draft = {
    ...normalized,
    id: randomBytes(16).toString("hex"),
    title: "Legacy",
    base_version: 0,
    revision: 1,
    status: "draft",
    created_at: 1,
  };
  const draftBytes = JSON.stringify(draft);
  await system.pool.query("INSERT INTO studio_drafts VALUES($1,$2,$3)", [
    draft.id,
    app.id,
    draftBytes,
  ]);
  const version: StudioVersion = {
    ...normalized,
    id: randomBytes(16).toString("hex"),
    version: 1,
    draft_id: draft.id,
    fingerprint: digest(normalized),
    published_by: actor.actor_id,
    published_at: 1,
  };
  const versionBytes = JSON.stringify(version);
  await system.pool.query("INSERT INTO studio_versions VALUES($1,$2,$3,1,$4)", [
    version.id,
    app.id,
    versionBytes,
    draft.id,
  ]);
  const configuration: ManagedConnectionChange["configuration"] = {
    name: "Lossless",
    base_url: "https://example.com",
    method: "GET",
    path: "/leases",
    auth_type: "none",
    auth_header: "Authorization",
    auth_location: "header",
    timeout_seconds: 4,
    path_parameters: {},
    query_parameters: { cursor: "cursor", page_size: "page_size" },
    body_parameters: {},
    output_parameters: {
      items: "/items",
      next_cursor: "/next_cursor",
      cleared_code: "/cleared_code",
    },
  };
  const legacyIntegration = {
    id: randomBytes(16).toString("hex"),
    revision: 1,
    name: "Lossless",
    mode: "managed",
    capability: canonicalJson(capability),
    response: "{}",
    approved: false,
    execution_enabled: false,
    configuration: canonicalJson({
      schema_version: 1,
      configuration,
      credentials: {},
      capability_digest: digest(capability),
      registered_revision: null,
      created_at: 1,
      created_by: actor.actor_id,
    }),
  };
  const integrationBytes = JSON.stringify(legacyIntegration);
  await system.pool.query("INSERT INTO connect_integrations VALUES($1,$2,$3)", [
    legacyIntegration.id,
    app.id,
    integrationBytes,
  ]);
  const client = await system.pool.connect();
  try {
    await client.query("BEGIN");
    await provisionManagedConnectionReads(client);
    expect(
      (
        await client.query(
          "SELECT count(*)::int AS count FROM servinexa_managed_connection_reads_metadata",
        )
      ).rows[0].count,
    ).toBe(1);
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
  expect(
    (
      await system.pool.query(
        "SELECT to_regclass('studio_capability_contracts') AS name",
      )
    ).rows[0].name,
  ).toBeNull();
  await installManagedConnectionReads(system.pool);
  await installManagedConnectionReads(system.pool);
  expect(
    (
      await system.pool.query(
        "SELECT document FROM studio_drafts WHERE id=$1",
        [draft.id],
      )
    ).rows[0].document,
  ).toBe(draftBytes);
  expect(
    (
      await system.pool.query(
        "SELECT document FROM studio_versions WHERE id=$1",
        [version.id],
      )
    ).rows[0].document,
  ).toBe(versionBytes);
  expect(
    (
      await system.pool.query(
        "SELECT document FROM connect_integrations WHERE id=$1",
        [legacyIntegration.id],
      )
    ).rows[0].document,
  ).toBe(integrationBytes);
  const rows = await system.pool.query(
    "SELECT capability,source_kind FROM studio_capability_contracts WHERE application_id=$1 AND capability_digest=$2 ORDER BY source_kind",
    [app.id, digest(capability)],
  );
  expect(rows.rows.map((row) => row.source_kind)).toEqual([
    "draft",
    "managed",
    "version",
  ]);
  expect(
    rows.rows.every((row) => row.capability === canonicalJson(capability)),
  ).toBe(true);
  const service = new ManagedConnections(
    system.control,
    new ManagedConnectionCredentials(system.key),
  );
  expect(
    (
      await service.get(
        actor,
        app.id,
        capability.id,
        capability.contract_version,
        digest(capability),
      )
    ).revision,
  ).toBe(1);
  await system.control.saveDraft(actor, app.id, {
    ...document,
    title: "New lossless draft",
    base_version: 0,
  });
  await service.save(
    actor,
    app.id,
    capability.id,
    capability.contract_version,
    {
      capability_digest: digest(capability),
      environment: "sandbox",
      expected_revision: 1,
      registered_revision: null,
      configuration,
    },
  );
  expect(
    (
      await service.get(
        actor,
        app.id,
        capability.id,
        capability.contract_version,
        digest(capability),
      )
    ).revision,
  ).toBe(2);
});

it("keeps exact-digest authority transactional across edits, deletion, reimport and immutable publication", async () => {
  const system = await controlSystem();
  cleanup.push(async () => {
    await system.app.close();
    await system.pool.end();
  });
  const actor = await system.identity.verify(CONTROL_TOKENS.admin);
  const app = await system.control.createApplication(
    actor,
    "Contract lifecycle",
    "",
  );
  const source = JSON.parse(
    readFileSync("demos/rent-service.studio.json", "utf8"),
  ) as ExperienceDocument;
  const capabilities = (parseJson(source.capabilities) as unknown[]).map(
    parseCapability,
  );
  const capability = capabilities.find(
    (item) => item.id === "rent.tenant.leases",
  )!;
  const originalDigest = digest(capability);
  const service = new ManagedConnections(
    system.control,
    new ManagedConnectionCredentials(system.key),
  );
  const get = (expected = digest(capability)) =>
    service.get(
      actor,
      app.id,
      capability.id,
      capability.contract_version,
      expected,
    );
  const draft = await system.control.saveDraft(actor, app.id, {
    ...source,
    title: "Original",
    base_version: 0,
  });
  expect((await get()).revision).toBe(0);
  capability.description = "Unsaved contract variant";
  const unsavedDigest = digest(capability);
  const lock = await system.pool.connect();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await lock.query("BEGIN");
    await lock.query(
      "LOCK TABLE studio_drafts,studio_versions IN ACCESS EXCLUSIVE MODE",
    );
    await expect(
      Promise.race([
        get(unsavedDigest),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("GET scanned authored history")),
            2000,
          );
        }),
      ]),
    ).rejects.toMatchObject({
      code: "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED",
    });
  } finally {
    if (timer) clearTimeout(timer);
    await lock.query("ROLLBACK");
    lock.release();
  }
  await expect(
    system.control.workspace(
      actor,
      app.id,
      (workspace) => {
        workspace.drafts[0]!.capabilities = canonicalJson(capabilities);
        workspace.audit[0]!.action =
          "force immutable audit rejection after metadata writes";
      },
      true,
    ),
  ).rejects.toMatchObject({ code: "IMMUTABLE_RECORD" });
  expect((await get(originalDigest)).revision).toBe(0);
  await expect(get(unsavedDigest)).rejects.toMatchObject({
    code: "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED",
  });
  const edited = await system.control.saveDraft(actor, app.id, {
    ...source,
    capabilities: canonicalJson(capabilities),
    title: "Edited",
    base_version: 0,
    id: draft.id,
    revision: draft.revision,
  });
  await expect(get(originalDigest)).rejects.toMatchObject({
    code: "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED",
  });
  expect((await get()).revision).toBe(0);
  const remove = (id: string) =>
    system.app.inject({
      method: "DELETE",
      url: `/control/api/studio/apps/${app.id}/drafts/${id}`,
      headers: { authorization: "Bearer " + CONTROL_TOKENS.admin },
    });
  expect((await remove(edited.id)).statusCode).toBe(200);
  await expect(get()).rejects.toMatchObject({
    code: "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED",
  });
  const imported = await system.control.saveDraft(actor, app.id, {
    ...source,
    capabilities: canonicalJson(capabilities),
    title: "Reimported",
    base_version: 0,
  });
  const publication = await system.control.publish(
    actor,
    app.id,
    imported.id,
    imported.revision,
  );
  const publicationBytes = (
    await system.pool.query(
      "SELECT document FROM studio_versions WHERE id=$1",
      [publication.id],
    )
  ).rows[0].document;
  const publishedDigest = digest(capability);
  capability.description = "A later working draft";
  const working = await system.control.saveDraft(actor, app.id, {
    ...source,
    capabilities: canonicalJson(capabilities),
    title: "Working",
    base_version: 1,
  });
  expect((await remove(working.id)).statusCode).toBe(200);
  await expect(get()).rejects.toMatchObject({
    code: "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED",
  });
  expect((await get(publishedDigest)).revision).toBe(0);
  expect((await remove(imported.id)).statusCode).toBe(409);
  expect(
    (
      await system.pool.query(
        "SELECT document FROM studio_versions WHERE id=$1",
        [publication.id],
      )
    ).rows[0].document,
  ).toBe(publicationBytes);
  expect(
    (
      await system.pool.query(
        "SELECT capability_digest FROM studio_capability_contracts WHERE source_kind='version' AND source_id=$1 AND capability_id=$2",
        [publication.id, capability.id],
      )
    ).rows[0].capability_digest,
  ).toBe(publishedDigest);
});

import { expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { canonicalJson } from "@servinexa/contracts";
import type { ChannelPublication } from "../../apps/api/src/application/channels.js";
import type { NativeUssdConnection } from "../../apps/api/src/config/native-ussd.js";
import { retainedUssdMenuPrivacy } from "../../apps/api/src/infrastructure/ussd-menu-privacy.js";

it("caches bounded USSD privacy snapshots and invalidates them on revision, expiry or activation", async () => {
  let revision = 1;
  const definition = canonicalJson({
    schema_version: "1.1", id: "retained-menu", name: "Retained menu", default_locale: "en",
    entry: "end", messages: {end: "Finished"}, nodes: {end: {type: "end", message: "end"}},
  });
  const version = {id: "publication", definition, capabilities: "[]"};
  const query = vi.fn(async (sql: string) => ({rows: sql.startsWith("SELECT channel_revision")
    ? [{channel_revision: revision}] : [{document: JSON.stringify(version)}]}));
  const database = {query} as unknown as Pool;
  const template = {tenant_id: "owner", application_id: "application", service_key: "779",
    version_id: "publication", integrations: []} as unknown as NativeUssdConnection;
  const publication = {tenant_id: "owner", version} as ChannelPublication;
  const historyReads = () => query.mock.calls.filter(([sql]) => sql.includes("UNION SELECT")).length;
  for (let turn = 0; turn < 10; turn++)
    await retainedUssdMenuPrivacy(database, publication, template, 100, database);
  expect(historyReads()).toBe(1);
  revision++;
  await retainedUssdMenuPrivacy(database, publication, template, 100, database);
  expect(historyReads()).toBe(2);
  await retainedUssdMenuPrivacy(database, publication, template, 131, database);
  expect(historyReads()).toBe(3);
  await retainedUssdMenuPrivacy(database, publication, template, 131, database, true);
  expect(historyReads()).toBe(4);
});

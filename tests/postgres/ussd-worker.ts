import { Pool } from "pg";
import type { InvocationJournal } from "../../apps/api/src/application/journal.js";
import type { UssdRequest } from "../../apps/api/src/application/ussd.js";
import type { ChannelInput } from "@servinexa/contracts";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin)
  chunks.push(Buffer.from(chunk as Uint8Array));
const data = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
  schema: string;
  key: string;
  request?: UssdRequest;
  chat?: { id: string; message_id: string; sequence: number; input: ChannelInput };
};
const url = new URL(process.env.SERVINEXA_TEST_DATABASE_URL ?? "");
if (
  url.protocol !== "postgresql:" ||
  url.hostname !== "127.0.0.1" ||
  url.username !== "servinexa_fixture" ||
  url.password ||
  url.search ||
  url.pathname !== "/servinexa_phase2" ||
  !/^test_phase2_[a-f0-9]{32}$/.test(data.schema)
)
  throw new Error("Owned fixture required");
const pool = new Pool({
  connectionString: url.toString(),
  ssl: false,
  options: "-csearch_path=" + data.schema,
  max: 4,
});
const { ControlPlane } = (await import(
  new URL("../../apps/api/dist/application/control-plane.js", import.meta.url)
    .href
)) as typeof import("../../apps/api/src/application/control-plane.js");
const { PostgresControlRepository } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/control-repository.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/control-repository.js");
const { PostgresInvocationJournal } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/postgres-journal.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/postgres-journal.js");
const { DevelopmentControlIdentity } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/control-identity.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/control-identity.js");
const { TrustedStudioRuntime } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/studio-runtime.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/studio-runtime.js");
const { DisabledHttpConfiguration } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/control-integrations.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/control-integrations.js");
const { localPlatform } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/local-platform.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/local-platform.js");
const { randomIdentifier, epochClock } = (await import(
  new URL(
    "../../apps/api/dist/infrastructure/development-auth.js",
    import.meta.url,
  ).href
)) as typeof import("../../apps/api/src/infrastructure/development-auth.js");
const key = Buffer.from(data.key, "base64"),
  underlying = new PostgresInvocationJournal(pool);
const journal: InvocationJournal = {
  transaction: async (lock, work) => {
    const result = await underlying.transaction(lock, work);
    if (
      result &&
      typeof result === "object" &&
      "token" in result &&
      "request" in result
    ) {
      console.log("claim-committed");
      await new Promise<never>(() => {});
    }
    return result;
  },
};
const control = new ControlPlane({
  repository: new PostgresControlRepository(pool),
  identity: new DevelopmentControlIdentity(new Map(), "test"),
  templates: [],
  clock: epochClock,
  newId: randomIdentifier,
  validationKey: key,
  integrations: new DisabledHttpConfiguration(key),
  runtime: new TrustedStudioRuntime(journal, key, epochClock),
});
try {
  const local = localPlatform(control, pool, key, new Map());
  if (data.chat)
    await local.channels.chat({ actor_id: "admin", tenant_id: "default", role: "admin",
      development: true, production_allowed: false }, data.chat.id, data.chat.message_id, data.chat.sequence, data.chat.input);
  else await local.ussd.process("default", data.request!);
} finally {
  await pool.end();
}

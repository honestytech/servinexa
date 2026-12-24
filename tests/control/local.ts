import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import net from "node:net";
import path from "node:path";
import { Pool } from "pg";
import {
  CARRIER_TOKEN,
  CONTROL_TOKENS,
  controlCredentials,
  studioTemplates,
  whatsappAccounts,
  whatsappKeys,
  chatCredentials,
  CHAT_CUSTOMER_TOKEN,
} from "./fixture-data.ts";
import { omnichannelDemo } from "./omnichannel-demo.ts";
import { studioProxy } from "./proxy.ts";
import { provisionManagedConnectionReads } from "../../apps/api/src/infrastructure/managed-connection-read-schema.ts";

if (process.env.SERVINEXA_RENT_LOCAL_DIRECTORY ||
    process.env.SERVINEXA_RENT_TENANT_CONFIG_FILE ||
    process.env.SERVINEXA_RENT_FRONTEND_LOGIN ||
    process.env.SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE)
  throw new Error("Private rent handoffs require pnpm studio:rent-tenant, never disposable fixtures");

const rentTenantMode = process.env.SERVINEXA_LOCAL_RENT_TENANT === "true";
if (
  rentTenantMode &&
  (!process.argv.includes("--browser") || process.env.NODE_ENV !== "test")
)
  throw new Error("Rent tenant browser fixture requires the owned test runner");

const browserGrep = process.env.SERVINEXA_STUDIO_GREP;
const browserProject = process.env.SERVINEXA_STUDIO_PROJECT;
const qualifiedFrontends = process.env.SERVINEXA_QUALIFIED_FRONTENDS
  ? (JSON.parse(process.env.SERVINEXA_QUALIFIED_FRONTENDS) as {
      web: string;
      "admin-web": string;
    })
  : undefined;
if (
  qualifiedFrontends &&
  (!["test", "development"].includes(process.env.NODE_ENV ?? "") ||
    !process.argv.includes("--browser") ||
    !["web", "admin-web"].every((name) =>
      /^http:\/\/127\.0\.0\.1:[0-9]+$/.test(
        qualifiedFrontends[name as keyof typeof qualifiedFrontends] ?? "",
      ),
    ))
)
  throw new Error(
    "Qualified frontends require owned loopback browser fixtures",
  );
if (browserGrep) {
  if (browserGrep.length > 1000)
    throw new Error("Browser selector is too long");
  new RegExp(browserGrep);
}
if (browserProject && !["desktop", "mobile"].includes(browserProject))
  throw new Error("Browser project must be desktop or mobile");

const url = new URL(process.env.SERVINEXA_TEST_DATABASE_URL ?? "");
if (
  url.protocol !== "postgresql:" ||
  url.hostname !== "127.0.0.1" ||
  url.username !== "servinexa_fixture" ||
  url.password ||
  url.search ||
  url.pathname !== "/servinexa_phase2"
)
  throw new Error("Owned fixture database required");
if (process.env.NODE_ENV === "production")
  throw new Error("Local fixtures are forbidden in production");
const schema = "test_phase2_" + randomUUID().replaceAll("-", "");
const pool = new Pool({
  connectionString: url.toString(),
  ssl: false,
  options: "-csearch_path=" + schema,
});
const { createApp } = await import("../../apps/api/dist/app.js");
const { ControlPlane } =
  await import("../../apps/api/dist/application/control-plane.js");
const { PostgresControlRepository } =
  await import("../../apps/api/dist/infrastructure/control-repository.js");
const { DEFAULT_SANDBOX_LIMITS } = await import("@servinexa/contracts");
const { DevelopmentControlIdentity } =
  await import("../../apps/api/dist/infrastructure/control-identity.js");
const { DisabledHttpConfiguration } =
  await import("../../apps/api/dist/infrastructure/control-integrations.js");
const { TrustedStudioRuntime } =
  await import("../../apps/api/dist/infrastructure/studio-runtime.js");
const { PostgresInvocationJournal } =
  await import("../../apps/api/dist/infrastructure/postgres-journal.js");
const { epochClock, randomIdentifier } =
  await import("../../apps/api/dist/infrastructure/development-auth.js");
const { localPlatform } =
  await import("../../apps/api/dist/infrastructure/local-platform.js");
const { LocalDocumentFiles } =
  await import("../../apps/api/dist/infrastructure/local-document-files.js");
const { PostgresPrivateDocuments } =
  await import("../../apps/api/dist/infrastructure/private-documents.js");
class LocalFixtureIdentity extends DevelopmentControlIdentity {
  async configuration(portal: "customer" | "operator" = "customer") {
    if (process.env.NODE_ENV === "production")
      throw new Error("Local fixtures are forbidden in production");
    return {
      configured: false,
      development: true,
      production_allowed: false,
      local_credential:
        portal === "operator" ? CONTROL_TOKENS.operator : CONTROL_TOKENS.admin,
    };
  }
}
const identity = new LocalFixtureIdentity(controlCredentials(), "development"),
  key = randomBytes(32);
const control = new ControlPlane({
  repository: new PostgresControlRepository(pool, {
    limits: {
      ...DEFAULT_SANDBOX_LIMITS,
      applications: 1000,
      preview_starts_per_day: 10000,
      preview_requests_per_minute: 10000,
      drafts_per_application: 1000,
      storage_bytes: 512 * 1024 * 1024,
    },
    clock: epochClock,
  }),
  identity,
  templates: studioTemplates(),
  clock: epochClock,
  newId: randomIdentifier,
  validationKey: key,
  integrations: new DisabledHttpConfiguration(key),
  runtime: new TrustedStudioRuntime(
    new PostgresInvocationJournal(pool),
    key,
    epochClock,
  ),
});
const documentStorage = path.resolve("test-results/studio-documents");
mkdirSync(documentStorage, { recursive: true });
const documentDirectory = mkdtempSync(
  path.join(documentStorage, "servinexa-local-documents-"),
);
const documentFiles = new LocalDocumentFiles(documentDirectory);
const documents = new PostgresPrivateDocuments(
  pool,
  key,
  epochClock,
  randomIdentifier,
  30,
  async (actor) => {
    if (!actor.development || process.env.NODE_ENV === "production")
      throw new Error("Local development identity required");
  },
  documentFiles,
);
const local = localPlatform(
  control,
  pool,
  key,
  new Map([[CARRIER_TOKEN, "default"]]),
  whatsappAccounts(),
  whatsappKeys(),
  chatCredentials(),
  undefined,
  { documents, exists: (id) => documentFiles.has(id) },
);
const app = createApp(control, local),
  children: ChildProcess[] = [],
  directory = ".next-servinexa-" + randomIdentifier();
const directories = ["web", "admin-web"].map((name) =>
  path.resolve(name, directory),
);
let documentPurge: ReturnType<typeof setInterval> | undefined;
app.addHook("onReady", async () => {
  await documents.purge();
  documentPurge = setInterval(() => {
    void documents
      .purge()
      .catch(() => app.log.error("Local document retention purge failed"));
  }, 60_000);
  documentPurge.unref();
});
app.addHook("onClose", async () => {
  clearInterval(documentPurge);
});
async function port() {
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  if (!address || typeof address === "string")
    throw new Error("Fixture port unavailable");
  const value = address.port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return value;
}
let diagnostics = "";
let proxy: Awaited<ReturnType<typeof studioProxy>> | undefined;
let servingApp = app;
let rentTenant:
  | Awaited<
      ReturnType<typeof import("./rent-tenant-fixture.ts").rentTenantSystem>
    >
  | undefined;
async function next(name: string, port: number, api: string) {
  if (qualifiedFrontends) {
    const address = qualifiedFrontends[name as keyof typeof qualifiedFrontends];
    if (
      !(
        await fetch(address + (name === "web" ? "/studio" : "/admin"), {
          signal: AbortSignal.timeout(10000),
        })
      ).ok
    )
      throw new Error("Qualified frontend readiness failed");
    return address;
  }
  const require = createRequire(path.resolve(name, "package.json"));
  const child = spawn(
    process.execPath,
    [
      require.resolve("next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: path.resolve(name),
      env: {
        ...process.env,
        NODE_ENV: "development",
        NEXT_TELEMETRY_DISABLED: "1",
        SERVINEXA_LOCAL_API_URL: api,
        SERVINEXA_SINGLE_HOST: "true",
        SERVINEXA_LOCAL_NEXT_DIST: directory,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  children.push(child);
  const capture = (chunk: Buffer) => {
    diagnostics = (diagnostics + chunk.toString()).slice(-8000);
  };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);
  child.once("error", (error) => {
    diagnostics += error.message;
  });
  const address = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(diagnostics);
    try {
      if (
        (
          await fetch(address + (name === "web" ? "/studio" : "/admin"), {
            signal: AbortSignal.timeout(1000),
          })
        ).ok
      )
        return address;
    } catch {
      /* Wait only for this owned server. */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Owned Next.js server did not become ready: " + diagnostics);
}
try {
  await pool.query("BEGIN");
  await pool.query(`CREATE SCHEMA "${schema}"`);
  await pool.query(readFileSync("tests/control/bootstrap.sql", "utf8"));
  await pool.query(
    readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
  );
  await pool.query(
    readFileSync("apps/api/migrations/0002_canonical_ussd.sql", "utf8"),
  );
  await pool.query(
    readFileSync("apps/api/migrations/0003_omnichannel.sql", "utf8"),
  );
  await provisionManagedConnectionReads(pool);
  await pool.query(
    readFileSync("apps/api/migrations/sandbox/0001_usage.sql", "utf8"),
  );
  if (process.env.SERVINEXA_LOCAL_PHONE_VERIFICATION === "true")
    await pool.query(
      readFileSync(
        "apps/api/migrations/phone-verification/0001_twilio_verify.sql",
        "utf8",
      ),
    );
  await pool.query("COMMIT");
  const { seedLegacy4308 } =
    await import("../../apps/api/dist/infrastructure/legacy-studio.js");
  await seedLegacy4308(control, await identity.verify(CONTROL_TOKENS.admin));
  if (process.env.SERVINEXA_LOCAL_PHONE_VERIFICATION === "true") {
    const actor = await identity.verify(CONTROL_TOKENS.admin);
    const application = await control.createApplication(
      actor,
      "Phone verification · local preview",
      "Synthetic request; no customer API or SMS execution from chat.",
    );
    const template = studioTemplates()[1]!;
    const capabilities = JSON.parse(template.capabilities) as {
      id: string;
      contract_version: string;
    }[];
    for (const capability of capabilities)
      await control.integration(actor, application.id, {
        name: "Synthetic request",
        mode: "mock",
        capability: JSON.stringify(capability),
        response:
          template.responses[
            capability.id + ":" + capability.contract_version
          ]!,
        configuration: "{}",
      });
    const draft = await control.saveDraft(actor, application.id, {
      ...template,
      title: "Phone verification · local preview",
      base_version: 0,
    });
    const version = await control.publish(
      actor,
      application.id,
      draft.id,
      draft.revision,
    );
    await local.channels.bind(actor, application.id, {
      channel: "web_chat",
      version_id: version.id,
      name: "OTP local chat",
    });
    console.log(
      "OTP preview: choose Phone verification · local preview, then its Web Chat phone. After confirming the synthetic request, use an international phone number and code 123456. Chat never sends SMS. The separate Twilio test panel sends a real SMS only after customer credentials and consent.",
    );
  }
  if (rentTenantMode) {
    const { rentTenantSystem } = await import("./rent-tenant-fixture.ts");
    rentTenant = await rentTenantSystem({ admissionBridge: true });
    await rentTenant.s.control.saveDraft(
      rentTenant.actor,
      rentTenant.application.id,
      {
        ...rentTenant.document,
        title: "Connected tenant fixture",
        base_version: 0,
      },
    );
    servingApp = rentTenant.api;
  }
  const api = await servingApp.listen({ host: "127.0.0.1", port: 0 });
  if (!(await fetch(api + "/health")).ok)
    throw new Error("Owned API readiness failed");
  const [webPort, operatorPort] = await Promise.all([port(), port()]);
  const [webServer, operatorServer] = await Promise.all([
    next("web", webPort, api),
    next("admin-web", operatorPort, api),
  ]);
  proxy = await studioProxy(
    webServer,
    operatorServer,
    qualifiedFrontends ? api : undefined,
  );
  const web = proxy.url,
    operator = proxy.url;
  console.log(
    `Owned local portal: ${web}/portal\nOwned local Studio: ${web}/studio\nOwned local operator: ${operator}/admin\nLocal Studio and operator sign in automatically with separate synthetic identities. Add ?local_auth=manual to test another role.`,
  );
  console.log(
    `Synthetic carrier token: ${CARRIER_TOKEN}\nOwned XML-RPC endpoint: ${api}/api/v1/ussd/endpoint`,
  );
  console.log(
    `Owned embedded chat: ${web}/chat\nSynthetic Web Chat customer token: ${CHAT_CUSTOMER_TOKEN}`,
  );
  console.log(
    `Private local documents: ${documentFiles.directory}\nDocument uploads are encrypted local files, never public assets. They and the disposable database are removed when this runner stops.`,
  );
  if (process.argv.includes("--omnichannel-demo")) {
    await omnichannelDemo(api);
  } else if (process.argv.includes("--browser")) {
    const child = spawn(
      "pnpm",
      [
        "--filter",
        "@servinexa/studio-web",
        "exec",
        "playwright",
        "test",
        "--config",
        "playwright.studio.config.ts",
        ...(browserGrep ? ["--grep", browserGrep] : []),
        ...(browserProject ? ["--project", browserProject] : []),
      ],
      {
        env: {
          ...process.env,
          SERVINEXA_STUDIO_URL: web,
          SERVINEXA_OPERATOR_URL: operator,
          SERVINEXA_STUDIO_ADMIN_TOKEN: CONTROL_TOKENS.admin,
          SERVINEXA_STUDIO_OPERATOR_TOKEN: CONTROL_TOKENS.operator,
          SERVINEXA_CHAT_CUSTOMER_TOKEN: CHAT_CUSTOMER_TOKEN,
          ...(rentTenant
            ? { SERVINEXA_RENT_TENANT_APP: rentTenant.application.id }
            : {}),
          SERVINEXA_WHATSAPP_FIXTURES: JSON.stringify(
            [...whatsappAccounts().values()]
              .filter((account) => account.tenant_id === "default")
              .map((account) => ({
                id: account.id,
                ownership: account.mode,
                key: whatsappKeys().get(account.id)!.toString("hex"),
              })),
          ),
        },
        stdio: "inherit",
      },
    );
    const [code] = await once(child, "exit");
    if (code !== 0) throw new Error("Studio browser verification failed");
  } else {
    console.log(
      "Local disposable data only. Stop with Ctrl-C; the runner removes owned resources.",
    );
    await new Promise<void>((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  }
} finally {
  await proxy?.close();
  for (const child of children)
    if (child.exitCode === null) child.kill("SIGTERM");
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null) return;
      await Promise.race([
        once(child, "exit"),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (child.exitCode === null) {
        child.kill("SIGKILL");
        await once(child, "exit");
      }
    }),
  );
  await servingApp.close();
  if (servingApp !== app) await app.close();
  await rentTenant?.close();
  await pool.end();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  rmSync(documentDirectory, { recursive: true, force: true });
  console.log(
    "Owned API and Next.js servers stopped; named local build directories removed.",
  );
}

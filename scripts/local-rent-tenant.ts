/**
 * Private localhost acceptance harness, not a deployment or operational migration.
 * Launch: pnpm studio:rent-tenant. Handoffs may be installed after startup in
 * SERVINEXA_RENT_LOCAL_DIRECTORY/{connection,admission,secrets}.json (0600).
 * Ctrl-C preserves the draft, execution keys and PostgreSQL journal.
 * Default storage: data/rent-local (gitignored). Never delete it to restart.
 * After an unclean stop, inspect runner.lock and postgres/postmaster.pid;
 * an abandoned lock requires explicit manual recovery, never process adoption.
 * Smoke: SERVINEXA_RENT_RUNNER_SMOKE=true pnpm exec vitest run
 * tests/http/local-rent-runner.test.ts (owned synthetic data, no handoffs).
 */
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  unlinkSync,
  rmSync,
  fsyncSync,
} from "node:fs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { provisionManagedConnectionReads } from "../apps/api/src/infrastructure/managed-connection-read-schema.ts";
import { createRequire } from "node:module";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { API_PATHS, canonicalApiPath } from "@servinexa/contracts";
import { studioProxy } from "../tests/control/proxy.ts";
import { loadRentTenantDemo } from "./rent-tenant-demo.ts";

interface LoginKeys {
  username: string;
  password: string;
  accessToken: string;
  unlinkedAccessToken: string;
}
export function localApiAuthorization(
  keys: LoginKeys,
  applicationId: string,
  previewCredential?: string,
) {
  const primary = localAuthorization(keys);
  const unlinked = Buffer.from("Bearer " + keys.unlinkedAccessToken);
  const preview = previewCredential
    ? Buffer.from("Bearer " + previewCredential)
    : undefined;
  const operationRuns = new RegExp(
    "^" + API_PATHS.control + "/studio/apps/[^/]+/operation-runs(?:/|$)",
  );
  return (value: string | undefined, url = "") => {
    if (primary(value)) return true;
    const candidate = Buffer.from(value ?? "");
    const pathname = url.split("?")[0] ?? "";
    if (
      preview &&
      candidate.length === preview.length &&
      timingSafeEqual(candidate, preview)
    )
      return (
        !pathname.includes("%") &&
        !operationRuns.test(canonicalApiPath(pathname))
      );
    if (
      candidate.length !== unlinked.length ||
      !timingSafeEqual(candidate, unlinked)
    )
      return false;
    return (
      pathname === "/health" ||
      ["/api/v1/control", "/control/api"].some((prefix) => {
        const root = `${prefix}/studio/apps/${applicationId}/operation-runs`;
        return (
          pathname === root ||
          (pathname?.startsWith(root + "/") &&
            /^[a-f0-9]{32}$/.test(pathname.slice(root.length + 1)))
        );
      })
    );
  };
}
const previewForwardingHeader = "x-servinexa-local-preview-forwarding";
export function localPreviewRequest(
  headers: http.IncomingHttpHeaders,
  forwardingKey?: string,
) {
  const host = headers.host;
  const forwardedHost = headers["x-forwarded-host"] ?? host;
  const proof = headers[previewForwardingHeader];
  const expected = Buffer.from(forwardingKey ?? "");
  const candidate = Buffer.from(typeof proof === "string" ? proof : "");
  const trustedForwarding =
    expected.length > 0 &&
    candidate.length === expected.length &&
    timingSafeEqual(candidate, expected);
  const loopback = (value: string | string[] | undefined) =>
    typeof value === "string" &&
    /^(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]+$/.test(value);
  return (
    loopback(host) &&
    (!headers["x-forwarded-host"] || trustedForwarding) &&
    loopback(forwardedHost) &&
    (!headers.origin || headers.origin === "http://" + forwardedHost) &&
    headers["sec-fetch-site"] !== "cross-site"
  );
}
export function privateDirectory(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  )
    throw new Error(
      "Rent local directory must be owner-private (0700), not a symlink",
    );
}
export function privateFile(file: string) {
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  )
    throw new Error(
      "Rent local files must be owner-private (0600), not symlinks",
    );
  return readFileSync(file, "utf8");
}
function save(file: string, value: string) {
  const fd = openSync(file, "wx", 0o600);
  try {
    writeFileSync(fd, value);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const parent = openSync(path.dirname(file), "r");
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}
function persistent(file: string, initial: () => string) {
  if (!existsSync(file)) save(file, initial());
  return privateFile(file);
}
export function localAuthorization(keys: LoginKeys) {
  const expected = [
    "Basic " +
      Buffer.from(`${keys.username}:${keys.password}`).toString("base64"),
    "Bearer " + keys.accessToken,
  ].map((value) => Buffer.from(value));
  return (value: string | undefined) => {
    const candidate = Buffer.from(value ?? "");
    return expected.some(
      (secret) =>
        candidate.length === secret.length &&
        timingSafeEqual(candidate, secret),
    );
  };
}
export function frontendEnvironment(
  source: NodeJS.ProcessEnv,
  loginFile: string,
  api: string,
  buildDirectory: string,
  browserAuth = true,
  autoLogin = false,
  forwardingKey?: string,
) {
  // Deliberate allowlist: provider credentials/handoffs never enter Next.
  return {
    PATH: source.PATH,
    HOME: source.HOME,
    LANG: source.LANG,
    NODE_ENV: "development",
    NEXT_TELEMETRY_DISABLED: "1",
    SERVINEXA_RENT_FRONTEND_LOGIN: loginFile,
    SERVINEXA_RENT_FRONTEND_BROWSER_AUTH: String(browserAuth),
    SERVINEXA_RENT_FRONTEND_AUTO_LOGIN: String(autoLogin),
    SERVINEXA_RENT_FRONTEND_FORWARDING_KEY: forwardingKey,
    SERVINEXA_LOCAL_API_URL: api,
    SERVINEXA_SINGLE_HOST: "true",
    SERVINEXA_LOCAL_NEXT_DIST: buildDirectory,
  };
}
export async function privateStudioReadiness(
  address: string,
  accessToken: string,
  browserAuth = true,
) {
  const anonymous = await fetch(address + "/studio", {
    redirect: "manual",
    signal: AbortSignal.timeout(2000),
  });
  await anonymous.body?.cancel();
  const protectedFrontend = anonymous.status === 401;
  if (anonymous.status !== (browserAuth ? 401 : 200))
    return { protected: protectedFrontend, ready: false };
  const authenticated = await fetch(address + "/studio", {
    headers: { authorization: "Bearer " + accessToken },
    redirect: "manual",
    signal: AbortSignal.timeout(2000),
  });
  await authenticated.body?.cancel();
  if (!authenticated.ok) return { protected: protectedFrontend, ready: false };
  const headers = { authorization: "Bearer " + accessToken };
  const identity = await fetch(
    address + "/servinexa-api" + API_PATHS.control + "/platform/me",
    { headers, redirect: "manual", signal: AbortSignal.timeout(2000) },
  );
  if (!identity.ok) {
    await identity.body?.cancel();
    return { protected: protectedFrontend, ready: false };
  }
  const actor = (await identity.json()) as {
    tenant_id?: unknown;
    role?: unknown;
  };
  if (
    !actor?.tenant_id ||
    typeof actor.tenant_id !== "string" ||
    actor.role === "operator"
  )
    return { protected: protectedFrontend, ready: false };
  const onboarding = await fetch(
    address + "/servinexa-api" + API_PATHS.control + "/platform/onboarding",
    { headers, redirect: "manual", signal: AbortSignal.timeout(2000) },
  );
  if (!onboarding.ok) {
    await onboarding.body?.cancel();
    return { protected: protectedFrontend, ready: false };
  }
  const workspace = (await onboarding.json()) as {
    profile?: { name?: unknown };
  };
  return {
    protected: protectedFrontend,
    ready: typeof workspace?.profile?.name === "string",
  };
}
export function acquireOwnership(directory: string) {
  const file = path.join(directory, "runner.lock");
  try {
    save(file, String(process.pid));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // Never race another recovering runner by unlinking a stale lock.
    throw new Error(
      "Rent local directory is locked; inspect runner.lock and postgres/postmaster.pid before manually clearing an abandoned lock",
      { cause: error },
    );
  }
  return () => unlinkSync(file);
}

// Next has no HTTP authentication setting. Preload this guard in its owned
// process (and inherited workers), before Next creates HTTP/WebSocket servers.
export function installFrontendGuard(
  loginFile: string,
  browserAuth = true,
  autoLogin = false,
  forwardingKey?: string,
) {
  if (autoLogin && !forwardingKey)
    throw new Error("Automatic preview requires its owned forwarding key");
  const authorize = localAuthorization(
    JSON.parse(privateFile(loginFile)) as LoginKeys,
  );
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (
    event: string | symbol,
    ...args: unknown[]
  ) {
    if (event === "request" || event === "upgrade") {
      const request = args[0] as http.IncomingMessage;
      if (autoLogin) {
        // Validate the original authority before Next rewrites its Host.
        delete request.headers["x-forwarded-host"];
        delete request.headers[previewForwardingHeader];
        delete request.headers.forwarded;
        request.headers["x-forwarded-proto"] = "http";
        if (!localPreviewRequest(request.headers)) {
          if (event === "request") {
            const response = args[1] as http.ServerResponse;
            response.writeHead(403, {
              "Cache-Control": "no-store",
              "Content-Type": "application/json",
            });
            response.end(
              JSON.stringify({ error: "LOCAL_PREVIEW_ORIGIN_REQUIRED" }),
            );
          } else {
            (args[1] as net.Socket).end(
              "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
            );
          }
          return true;
        }
        request.headers["x-forwarded-host"] = request.headers.host;
        request.headers[previewForwardingHeader] = forwardingKey;
      }
      if (browserAuth && !authorize(request.headers.authorization)) {
        if (event === "request") {
          const response = args[1] as http.ServerResponse;
          response.writeHead(401, {
            "WWW-Authenticate": 'Basic realm="Private local Studio"',
          });
          response.end();
        } else {
          (args[1] as net.Socket).end(
            "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
          );
        }
        return true;
      }
    }
    return emit.call(this, event, ...args);
  };
}
async function unusedPort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Loopback port unavailable");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}
async function stopChild(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, "exit");
  child.kill("SIGTERM");
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    stopped,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 5000);
    }),
  ]);
  clearTimeout(timer);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await stopped;
  }
}
function stopOwnedPostgres(data: string, marker: string | undefined) {
  const file = path.join(data, "postmaster.pid");
  if (!existsSync(file)) return;
  const current = privateFile(file).split("\n").slice(0, 3).join("\n");
  if (!marker || current !== marker)
    throw new Error(
      "PostgreSQL ownership changed; refusing to stop it or release the lock",
    );
  execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], {
    stdio: "pipe",
  });
}
function preserveFrontendTypes(buildDirectory: string) {
  const envFile = path.resolve("web/next-env.d.ts");
  const configFile = path.resolve("web/tsconfig.json");
  const originalEnv = readFileSync(envFile, "utf8");
  const originalConfig = readFileSync(configFile, "utf8");
  return () => {
    // Next dev rewrites tracked generated imports and appends its private build
    // paths. Remove only this runner's changes, retaining concurrent edits.
    const currentEnv = readFileSync(envFile, "utf8");
    const imports = /^import "[^"]+\/(?:routes|root-params)\.d\.ts";\r?\n/gm;
    const originalImports = originalEnv.match(imports) ?? [];
    const restoredEnv = currentEnv.replace(imports, (line) => {
      if (!line.includes(buildDirectory)) return line;
      const basename = line.includes("/root-params.")
        ? "/root-params."
        : "/routes.";
      return originalImports.find((value) => value.includes(basename)) ?? "";
    });
    if (restoredEnv !== currentEnv) writeFileSync(envFile, restoredEnv);
    const currentConfig = JSON.parse(readFileSync(configFile, "utf8"));
    const include = currentConfig.include as string[];
    const filtered = include.filter(
      (value) => !value.startsWith(buildDirectory + "/"),
    );
    if (filtered.length === include.length) return;
    currentConfig.include = filtered;
    const baseline = JSON.parse(originalConfig);
    writeFileSync(
      configFile,
      JSON.stringify(currentConfig) === JSON.stringify(baseline)
        ? originalConfig
        : JSON.stringify(currentConfig, null, 2) + "\n",
    );
  };
}
export async function runLocalRentTenant(
  options: {
    studioPort?: number;
    browserAuth?: boolean;
    autoLogin?: boolean;
  } = {},
) {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.SERVINEXA_TEST_DATABASE_URL ||
    process.env.DATABASE_URL
  )
    throw new Error(
      "Private local runner refuses production and external database configuration",
    );
  process.env.NODE_ENV = "development";
  const autoLogin = options.autoLogin === true;
  const forwardingKey = autoLogin
    ? randomBytes(32).toString("base64url")
    : undefined;
  const browserAuth = options.browserAuth ?? !autoLogin;
  process.umask(0o077);
  const directory = path.resolve(
    process.env.SERVINEXA_RENT_LOCAL_DIRECTORY ?? "data/rent-local",
  );
  privateDirectory(directory);
  const release = acquireOwnership(directory);
  const children: ChildProcess[] = [];
  let pool: Pool | undefined;
  let app:
    | Awaited<ReturnType<typeof import("../apps/api/dist/app.js").createApp>>
    | undefined;
  let proxy: Awaited<ReturnType<typeof studioProxy>> | undefined;
  let postgresStarted = false;
  let postgresMarker: string | undefined;
  let restoreFrontendTypes: (() => void) | undefined;
  let stopRequested = false;
  let resolveStop: () => void = () => {};
  const stopped = new Promise<void>((resolve) => {
    resolveStop = resolve;
  });
  const stop = () => {
    stopRequested = true;
    resolveStop();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const data = path.join(directory, "postgres");
  const buildDirectory = ".next-servinexa-" + randomBytes(16).toString("hex");
  const readyFile = path.join(directory, "ready.json");
  const connectionInfo = path.join(directory, "connection-info.json");
  try {
    for (const file of [readyFile, connectionInfo]) {
      if (existsSync(file)) {
        privateFile(file);
        unlinkSync(file);
      }
    }
    const loginFile = path.join(directory, "login.json");
    const keys = JSON.parse(
      persistent(loginFile, () =>
        JSON.stringify(
          {
            username: "rent-local",
            password: randomBytes(32).toString("hex"),
            accessToken: randomBytes(32).toString("hex"),
            unlinkedAccessToken: randomBytes(32).toString("hex"),
          },
          null,
          2,
        ),
      ),
    ) as LoginKeys;
    if (
      keys.username !== "rent-local" ||
      ![keys.password, keys.accessToken, keys.unlinkedAccessToken].every(
        (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value),
      )
    )
      throw new Error("Invalid private local login file");
    const localAccessFile = path.join(directory, "local-access.txt");
    const unlinkedAccessFile = path.join(directory, "unlinked-access.txt");
    for (const [file, token] of [
      [localAccessFile, keys.accessToken],
      [unlinkedAccessFile, keys.unlinkedAccessToken],
    ] as const) {
      if (persistent(file, () => token) !== token)
        throw new Error("Persisted private login identity conflict");
    }
    const keyFile = path.join(directory, "execution.key");
    const keyHex = persistent(keyFile, () => randomBytes(32).toString("hex"));
    if (!/^[a-f0-9]{64}$/.test(keyHex))
      throw new Error("Invalid durable execution key");
    const key = Buffer.from(keyHex, "hex");
    const passwordFile = path.join(directory, "postgres-password");
    const password = persistent(passwordFile, () =>
      randomBytes(32).toString("hex"),
    );
    if (!/^[a-f0-9]{64}$/.test(password))
      throw new Error("Invalid private database key");
    for (const name of ["connection.json", "admission.json", "secrets.json"])
      if (existsSync(path.join(directory, name)))
        privateFile(path.join(directory, name));
    if (existsSync(path.join(data, "postmaster.pid")))
      throw new Error(
        "Existing PostgreSQL process marker; refusing to adopt or stop another process",
      );
    if (!existsSync(path.join(data, "PG_VERSION"))) {
      if (existsSync(data))
        throw new Error(
          "Incomplete local cluster; preserve and inspect it manually",
        );
      execFileSync(
        "initdb",
        [
          "-D",
          data,
          "-U",
          "servinexa_rent_local",
          "--auth-local=scram-sha-256",
          "--auth-host=scram-sha-256",
          "--pwfile=" + passwordFile,
          "--no-locale",
          "--encoding=UTF8",
        ],
        { stdio: "pipe" },
      );
    } else privateDirectory(data);
    const postgresPort = await unusedPort();
    const postgresLog = path.join(directory, "postgres.log");
    if (existsSync(postgresLog)) privateFile(postgresLog);
    execFileSync(
      "pg_ctl",
      [
        "-D",
        data,
        "-l",
        postgresLog,
        "-o",
        `-h 127.0.0.1 -p ${postgresPort} -k '' -c password_encryption=scram-sha-256`,
        "-w",
        "-t",
        "30",
        "start",
      ],
      { stdio: "pipe" },
    );
    postgresStarted = true;
    postgresMarker = privateFile(path.join(data, "postmaster.pid"))
      .split("\n")
      .slice(0, 3)
      .join("\n");
    pool = new Pool({
      host: "127.0.0.1",
      port: postgresPort,
      user: "servinexa_rent_local",
      password,
      database: "postgres",
      ssl: false,
    });
    // This fixture projection is exclusively a local acceptance harness.
    // It is intentionally not an operational migration or production database.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(726546381)");
      const initialized = await client.query(
        "SELECT to_regclass('public.local_rent_harness') AS name",
      );
      if (!initialized.rows[0].name) {
        for (const file of [
          "tests/control/bootstrap.sql",
          "apps/api/migrations/0001_control_plane.sql",
          "apps/api/migrations/0002_canonical_ussd.sql",
          "apps/api/migrations/0003_omnichannel.sql",
          "apps/api/migrations/sandbox/0001_usage.sql",
        ])
          await client.query(readFileSync(file, "utf8"));
        await client.query(
          "CREATE TABLE local_rent_harness (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), application_id varchar(32), seeded boolean NOT NULL DEFAULT false)",
        );
        await client.query(
          "INSERT INTO local_rent_harness(singleton) VALUES(true)",
        );
      }
      await provisionManagedConnectionReads(client);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const { createApp } = await import("../apps/api/dist/app.js");
    const { ControlPlane } =
      await import("../apps/api/dist/application/control-plane.js");
    const { PostgresControlRepository } =
      await import("../apps/api/dist/infrastructure/control-repository.js");
    const { DevelopmentControlIdentity } =
      await import("../apps/api/dist/infrastructure/control-identity.js");
    const { DisabledHttpConfiguration } =
      await import("../apps/api/dist/infrastructure/control-integrations.js");
    const { TrustedStudioRuntime } =
      await import("../apps/api/dist/infrastructure/studio-runtime.js");
    const { PostgresInvocationJournal } =
      await import("../apps/api/dist/infrastructure/postgres-journal.js");
    const { PlatformService } =
      await import("../apps/api/dist/application/platform.js");
    const { PostgresPlatformRepository } =
      await import("../apps/api/dist/infrastructure/platform-repository.js");
    const { epochClock, randomIdentifier } =
      await import("../apps/api/dist/infrastructure/development-auth.js");
    const previewCredential = autoLogin
      ? "fixture-studio-admin-" + randomBytes(30).toString("base64url")
      : undefined;
    class PrivateIdentity extends DevelopmentControlIdentity {
      async configuration() {
        return {
          configured: false,
          development: true,
          production_allowed: false,
          ...(previewCredential
            ? { local_credential: previewCredential }
            : browserAuth
              ? { local_credential: keys.accessToken }
              : {}),
        };
      }
    }
    const identity = new PrivateIdentity(
      new Map([
        [
          keys.accessToken,
          { actor_id: "admin", tenant_id: "default", role: "admin" as const },
        ],
        [
          keys.unlinkedAccessToken,
          { actor_id: "admin", tenant_id: "default", role: "admin" as const },
        ],
        ...(previewCredential
          ? [
              [
                previewCredential,
                {
                  actor_id: "admin",
                  tenant_id: "default",
                  role: "admin" as const,
                },
              ] as const,
            ]
          : []),
      ]),
      "development",
    );
    const journal = new PostgresInvocationJournal(pool);
    const control = new ControlPlane({
      repository: new PostgresControlRepository(pool),
      identity,
      templates: [],
      clock: epochClock,
      newId: randomIdentifier,
      validationKey: key,
      integrations: new DisabledHttpConfiguration(key),
      runtime: new TrustedStudioRuntime(journal, key, epochClock),
    });
    const actor = await identity.verify(keys.accessToken);
    const state = (
      await pool.query("SELECT application_id, seeded FROM local_rent_harness")
    ).rows[0];
    let applicationId = state.application_id as string | null;
    if (!applicationId) {
      applicationId = randomIdentifier();
      await pool.query("UPDATE local_rent_harness SET application_id=$1", [
        applicationId,
      ]);
    }
    if (!/^[a-f0-9]{32}$/.test(applicationId))
      throw new Error("Invalid persisted app identity");
    if (
      !(await control.options.repository.application("default", applicationId))
    ) {
      let firstId = true;
      const seedControl = new ControlPlane({
        ...control.options,
        newId: () => {
          if (!firstId) return randomIdentifier();
          firstId = false;
          return applicationId;
        },
      });
      await seedControl.createApplication(
        actor,
        "Rent tenant · private local acceptance",
        "Separate confirmed operation panel; phone preview stays mock-only.",
      );
    }
    const appFile = path.join(directory, "application-id");
    if (existsSync(appFile)) {
      if (privateFile(appFile) !== applicationId)
        throw new Error("Persisted app identity conflict");
    } else save(appFile, applicationId);
    if (!state.seeded) {
      const alreadySaved = await control.workspace(
        actor,
        applicationId,
        (workspace) => workspace.drafts.length > 0,
      );
      if (!alreadySaved) {
        const { readProtectedRentJson, rentTenantConfiguration } =
          await import("../apps/api/dist/integrations/rent-tenant/configuration.js");
        const configurationFile = path.join(directory, "connection.json");
        const configuration = existsSync(configurationFile)
          ? rentTenantConfiguration(
              readProtectedRentJson(configurationFile),
              epochClock(),
            )
          : undefined;
        const connection = configuration?.connections.find(
          (item) =>
            item.application_id === applicationId &&
            item.tenant_id === actor.tenant_id,
        );
        if (configuration && !connection)
          throw new Error("Local rental demo requires an approved application scope");
        const document = loadRentTenantDemo(connection);
        await control.saveDraft(actor, applicationId, {
          ...document,
          title: "Rent tenant · local draft",
          base_version: 0,
        });
      }
      await pool.query("UPDATE local_rent_harness SET seeded=true");
    }
    const { LocalRentTenantIntegration } =
      await import("../apps/api/dist/integrations/rent-tenant/local.js");
    const integration = new LocalRentTenantIntegration({
      control,
      journal,
      key,
      clock: epochClock,
      applicationId,
      accessToken: keys.accessToken,
      unlinkedAccessToken: keys.unlinkedAccessToken,
      configurationFile: path.join(directory, "connection.json"),
      admissionFile: path.join(directory, "admission.json"),
      secretsFile: path.join(directory, "secrets.json"),
    });
    app = createApp(control, {
      platform: new PlatformService(
        new PostgresPlatformRepository(pool, epochClock, randomIdentifier),
        epochClock,
        { default: [] },
        randomIdentifier,
      ),
      operationRuns: integration,
      operationAdmission: integration.proof.bind(integration),
    });
    const authorizeApi = localApiAuthorization(
      keys,
      applicationId,
      previewCredential,
    );
    app.addHook("onRequest", async (request, reply) => {
      if (autoLogin) {
        reply.header("Cache-Control", "no-store");
        if (!localPreviewRequest(request.headers, forwardingKey))
          return reply
            .code(403)
            .send({ error: "LOCAL_PREVIEW_ORIGIN_REQUIRED" });
      }
      if (
        !browserAuth &&
        request.method === "GET" &&
        canonicalApiPath(request.url.split("?")[0] ?? "") ===
          API_PATHS.control + "/auth/config"
      )
        return;
      if (!authorizeApi(request.headers.authorization, request.url)) {
        if (browserAuth)
          reply.header(
            "WWW-Authenticate",
            'Basic realm="Private local Studio"',
          );
        return reply.code(401).send({ error: "AUTH_REQUIRED" });
      }
      if (request.headers.authorization?.startsWith("Basic "))
        request.headers.authorization = "Bearer " + keys.accessToken;
    });
    const api = await app.listen({ host: "127.0.0.1", port: 0 });
    const webPort = await unusedPort();
    const require = createRequire(path.resolve("web/package.json"));
    restoreFrontendTypes = preserveFrontendTypes(buildDirectory);
    const child = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(path.resolve("scripts/local-rent-tenant.ts")).href,
        require.resolve("next/dist/bin/next"),
        "dev",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(webPort),
      ],
      {
        cwd: path.resolve("web"),
        env: frontendEnvironment(
          process.env,
          loginFile,
          api,
          buildDirectory,
          browserAuth,
          autoLogin,
          forwardingKey,
        ),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(child);
    child.on("error", stop);
    child.on("exit", stop);
    // Framework diagnostics can contain request data; drain without logging.
    child.stdout?.resume();
    child.stderr?.resume();
    const web = `http://127.0.0.1:${webPort}`;
    let ready = false;
    for (let attempt = 0; attempt < 180 && !stopRequested; attempt++) {
      if (child.exitCode !== null) break;
      let probe: Awaited<ReturnType<typeof privateStudioReadiness>> | undefined;
      try {
        probe = await privateStudioReadiness(
          web,
          keys.accessToken,
          browserAuth,
        );
      } catch {
        /* Wait only for this owned frontend. */
      }
      if (probe && probe.protected !== browserAuth)
        throw new Error("Private Studio authentication guard failed");
      ready = probe?.ready ?? false;
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready || stopRequested)
      throw new Error("Private owned Studio did not become ready");
    proxy = await studioProxy(web, web, api, {
      ...(options.studioPort === undefined ? {} : { port: options.studioPort }),
      ...(browserAuth
        ? {
            authorize: (value: string | undefined, url = "") => {
              if (localAuthorization(keys)(value)) return true;
              const prefix = ["/servinexa-api/", "/admin/servinexa-api/"].find(
                (prefix) => url.startsWith(prefix),
              );
              return (
                !!prefix && authorizeApi(value, url.slice(prefix.length - 1))
              );
            },
          }
        : {}),
    });
    const readiness = await fetch(api + "/health", {
      headers: { authorization: "Bearer " + keys.accessToken },
    });
    if (!readiness.ok) throw new Error("Private API readiness failed");
    save(
      connectionInfo,
      JSON.stringify({
        api_url: api,
        studio_url: proxy.url + "/studio",
        application_id: applicationId,
      }),
    );
    save(
      readyFile,
      JSON.stringify({
        studio: proxy.url + "/studio",
        api,
        frontend: web,
        applicationId,
        postgresPort,
      }),
    );
    console.log(
      `Private local Studio: ${proxy.url}/studio\nConnection info file: ${connectionInfo}\n${browserAuth ? `Basic login file: ${loginFile}` : "Browser username/password prompt disabled (localhost only)."}\n${autoLogin ? "Automatic synthetic fixture sign-in enabled; its preview credential cannot execute real operations." : "Studio access token still required."}\nPrimary access key file: ${localAccessFile}\nUnlinked access key file: ${unlinkedAccessFile}\nDurable execution key: ${keyFile}\nApplication ID file: ${appFile}\nPrivate handoffs: ${directory}/{connection,admission,secrets}.json\nUse the separate confirmed operation panel. Missing handoffs disable real calls.\nNo publication, payment or live USSD activation. Ctrl-C preserves local history.`,
    );
    await stopped;
  } finally {
    await proxy?.close();
    for (const child of children) await stopChild(child);
    restoreFrontendTypes?.();
    await app?.close();
    await pool?.end();
    if (postgresStarted) stopOwnedPostgres(data, postgresMarker);
    if (existsSync(readyFile)) unlinkSync(readyFile);
    if (existsSync(connectionInfo)) unlinkSync(connectionInfo);
    rmSync(path.resolve("web", buildDirectory), {
      recursive: true,
      force: true,
    });
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    release();
  }
}
if (process.env.SERVINEXA_RENT_FRONTEND_LOGIN) {
  installFrontendGuard(
    process.env.SERVINEXA_RENT_FRONTEND_LOGIN,
    process.env.SERVINEXA_RENT_FRONTEND_BROWSER_AUTH !== "false",
    process.env.SERVINEXA_RENT_FRONTEND_AUTO_LOGIN === "true",
    process.env.SERVINEXA_RENT_FRONTEND_FORWARDING_KEY,
  );
} else if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runLocalRentTenant().catch(() => {
    console.error(
      "Private rent runner failed; inspect owned local configuration and cluster. No private values are logged.",
    );
    process.exitCode = 1;
  });
}

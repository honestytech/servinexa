import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  chmodSync,
  rmSync,
  symlinkSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import {
  acquireOwnership,
  frontendEnvironment,
  localAuthorization,
  localApiAuthorization,
  localPreviewRequest,
  privateDirectory,
  privateFile,
  privateStudioReadiness,
} from "../../scripts/local-rent-tenant.ts";
import { studioProxy } from "../control/proxy.ts";
import { Pool } from "pg";
import { ControlClient } from "@servinexa/api-client";

const keys = {
  username: "rent-local",
  password: "p".repeat(64),
  accessToken: "a".repeat(64),
  unlinkedAccessToken: "b".repeat(64),
};
const basic =
  "Basic " +
  Buffer.from(`${keys.username}:${keys.password}`).toString("base64");
const directories: string[] = [];
const cleanups: (() => Promise<unknown>)[] = [];
function directory() {
  mkdirSync("test-results/rent-runner-guards", { recursive: true });
  const value = mkdtempSync(
    path.resolve("test-results/rent-runner-guards/owned-"),
  );
  chmodSync(value, 0o700);
  directories.push(value);
  return value;
}
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  for (const value of directories.splice(0))
    rmSync(value, { recursive: true, force: true });
});
it("refuses shared files, shared directories and symlinked private handoffs", () => {
  const root = directory();
  privateDirectory(root);
  const file = path.join(root, "handoff.json");
  writeFileSync(file, "{}", { mode: 0o600 });
  expect(privateFile(file)).toBe("{}");
  chmodSync(file, 0o644);
  expect(() => privateFile(file)).toThrow("owner-private");
  chmodSync(file, 0o600);
  symlinkSync(file, path.join(root, "link"));
  expect(() => privateFile(path.join(root, "link"))).toThrow("owner-private");
  chmodSync(root, 0o755);
  expect(() => privateDirectory(root)).toThrow("owner-private");
});
it("never takes a live or abandoned ownership lock and permits clean restart", () => {
  const root = directory();
  const release = acquireOwnership(root);
  expect(() => acquireOwnership(root)).toThrow("locked");
  release();
  acquireOwnership(root)();
  writeFileSync(path.join(root, "runner.lock"), "999999999", { mode: 0o600 });
  expect(() => acquireOwnership(root)).toThrow("locked");
});
it.each(["tests/control/local.ts", "tests/postgres/run.ts"])(
  "refuses private handoffs in the ordinary disposable runner %s",
  (script) => {
    for (const variable of [
      "SERVINEXA_RENT_LOCAL_DIRECTORY",
      "SERVINEXA_RENT_TENANT_CONFIG_FILE",
      "SERVINEXA_RENT_FRONTEND_LOGIN",
    ]) {
      const result = spawnSync(process.execPath, [script], {
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          [variable]: "/not-read",
        },
        encoding: "utf8",
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("never disposable fixtures");
    }
  },
);
it("only accepts exact private Basic or Bearer credentials", () => {
  const authorize = localAuthorization(keys);
  for (const value of [basic, "Bearer " + keys.accessToken])
    expect(authorize(value)).toBe(true);
  for (const value of [
    undefined,
    "",
    "Bearer a",
    basic + "x",
    "bearer " + keys.accessToken,
    "Bearer " + keys.unlinkedAccessToken,
  ])
    expect(authorize(value)).toBe(false);
});
it("restricts the unlinked login key to health and the exact persisted app operation panel API", () => {
  const app = "c".repeat(32);
  const authorize = localApiAuthorization(keys, app);
  const key = "Bearer " + keys.unlinkedAccessToken;
  for (const route of [
    "/health",
    `/api/v1/control/studio/apps/${app}/operation-runs`,
    `/control/api/studio/apps/${app}/operation-runs/${"d".repeat(32)}`,
  ])
    expect(authorize(key, route)).toBe(true);
  for (const route of [
    "/studio",
    "/api/v1/control/auth/config",
    "/control/api/auth/config",
    `/api/v1/control/studio/apps/${"e".repeat(32)}/operation-runs`,
    `/api/v1/control/studio/apps/${app}/operation-runs/invalid`,
    `/api/v1/control/studio/apps/${app}/drafts`,
  ])
    expect(authorize(key, route)).toBe(false);
});
it("allows only the exact automatic fixture credential and never grants it operation execution", () => {
  const preview = "fixture-studio-admin-" + "f".repeat(40);
  const app = "c".repeat(32);
  const authorize = localApiAuthorization(keys, app, preview);
  for (const prefix of ["/api/v1/control", "/control/api"]) {
    expect(authorize("Bearer " + preview, prefix + "/platform/me")).toBe(true);
    expect(authorize("Bearer " + preview + "x", prefix + "/platform/me")).toBe(
      false,
    );
    expect(
      localApiAuthorization(keys, app)(
        "Bearer " + preview,
        prefix + "/platform/me",
      ),
    ).toBe(false);
    for (const id of [app, "d".repeat(32)])
      for (const suffix of ["", "/" + "e".repeat(32), "?limit=1"])
        expect(
          authorize(
            "Bearer " + preview,
            `${prefix}/studio/apps/${id}/operation-runs${suffix}`,
          ),
        ).toBe(false);
    for (const route of [
      `${prefix}/studio/apps/${app}/operation-r%75ns`,
      `${prefix}/studio/apps/${app}/%6fperation-runs/${"e".repeat(32)}`,
      `${prefix}/studio/apps/${app}/operation-r%2575ns`,
      `${prefix}/studio/apps/${app}/operation-runs%2f`,
      `${prefix}/studio/apps/${app}/operation-runs%`,
      prefix.replace("control", "%63ontrol") +
        `/studio/apps/${app}/operation-runs`,
    ])
      expect(authorize("Bearer " + preview, route)).toBe(false);
    expect(authorize("Bearer " + preview, prefix + "/platform/me?q=%75")).toBe(
      true,
    );
    expect(
      authorize(
        "Bearer " + keys.accessToken,
        `${prefix}/studio/apps/${app}/operation-runs`,
      ),
    ).toBe(true);
  }
});
it("limits automatic fixture access to literal loopback hosts and same-origin browser requests", () => {
  for (const host of ["127.0.0.1:35832", "localhost:35832", "[::1]:35832"]) {
    expect(localPreviewRequest({ host })).toBe(true);
    expect(
      localPreviewRequest({
        host,
        origin: "http://" + host,
        "sec-fetch-site": "same-origin",
      }),
    ).toBe(true);
    expect(
      localPreviewRequest(
        {
          host: "127.0.0.1:8082",
          "x-forwarded-host": host,
          "x-servinexa-local-preview-forwarding": "owned-fixture-proof",
          origin: "http://" + host,
        },
        "owned-fixture-proof",
      ),
    ).toBe(true);
  }
  for (const headers of [
    {},
    { host: "localhost.attacker.invalid:35832" },
    { host: "127.0.0.1.attacker.invalid:35832" },
    { host: "127.0.0.1:35832", origin: "https://attacker.invalid" },
    { host: "127.0.0.1:35832", origin: "http://127.0.0.1:35833" },
    { host: "127.0.0.1:35832", origin: "null" },
    { host: "127.0.0.1:35832", "sec-fetch-site": "cross-site" },
    {
      host: "attacker.invalid:35832",
      "x-forwarded-host": "localhost:35832",
    },
    {
      host: "127.0.0.1:8082",
      "x-forwarded-host": "attacker.invalid:35832",
    },
    {
      host: "127.0.0.1:8082",
      "x-forwarded-host": "localhost:35832, attacker.invalid",
    },
    {
      host: "127.0.0.1:8082",
      "x-forwarded-host": ["localhost:35832"],
    },
    {
      host: "127.0.0.1:8082",
      "x-forwarded-host": "localhost:35832",
      origin: "http://localhost:35832",
    },
    {
      host: "127.0.0.1:8082",
      "x-forwarded-host": "localhost:35832",
      "x-servinexa-local-preview-forwarding": "wrong-proof",
      origin: "http://localhost:35832",
    },
  ])
    expect(localPreviewRequest(headers)).toBe(false);
});
it("does not pass provider credentials or arbitrary Node preloads to Next", () => {
  const env = frontendEnvironment(
    {
      PATH: "/owned/bin",
      HOME: "/owned",
      RENT_API_SECRET: "private",
      GOOGLE_APPLICATION_CREDENTIALS: "/private",
      NODE_OPTIONS: "--import=untrusted",
      SERVINEXA_RENT_FRONTEND_BROWSER_AUTH: "false",
      SERVINEXA_RENT_SECRETS: "private",
    },
    "/owned/login.json",
    "http://127.0.0.1:1234",
    ".next-servinexa-owned",
  );
  expect(env).not.toHaveProperty("RENT_API_SECRET");
  expect(env).not.toHaveProperty("GOOGLE_APPLICATION_CREDENTIALS");
  expect(env).not.toHaveProperty("NODE_OPTIONS");
  expect(env).not.toHaveProperty("SERVINEXA_RENT_SECRETS");
  expect(env.SERVINEXA_RENT_FRONTEND_LOGIN).toBe("/owned/login.json");
  expect(env.SERVINEXA_RENT_FRONTEND_BROWSER_AUTH).toBe("true");
});
it.each([
  [200, 200, 200, false, false],
  [302, 200, 200, false, false],
  [401, 503, 200, true, false],
  [401, 200, 404, true, false],
  [401, 200, 200, true, true],
])(
  "requires protected Studio and working workspace login routes for readiness (%i / %i / %i)",
  async (
    anonymousStatus,
    authenticatedStatus,
    onboardingStatus,
    protectedExpected,
    readyExpected,
  ) => {
    const calls: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      calls.push(request.headers.authorization);
      if (request.url === "/servinexa-api/api/v1/control/platform/me") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ tenant_id: "default", role: "admin" }));
        return;
      }
      if (request.url === "/servinexa-api/api/v1/control/platform/onboarding") {
        response.writeHead(onboardingStatus, {
          "content-type": "application/json",
        });
        response.end(JSON.stringify({ profile: { name: "Owned workspace" } }));
        return;
      }
      response.writeHead(
        request.headers.authorization ? authenticatedStatus : anonymousStatus,
      );
      response.end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    cleanups.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned port required");
    expect(
      await privateStudioReadiness(
        `http://127.0.0.1:${address.port}`,
        keys.accessToken,
      ),
    ).toEqual({ protected: protectedExpected, ready: readyExpected });
    expect(calls).toEqual([
      undefined,
      ...(protectedExpected ? ["Bearer " + keys.accessToken] : []),
      ...(protectedExpected && authenticatedStatus === 200
        ? ["Bearer " + keys.accessToken, "Bearer " + keys.accessToken]
        : []),
    ]);
  },
);
async function upgradeStatus(
  address: string,
  authorization?: string,
  host = "localhost",
) {
  const url = new URL(address);
  const socket = net.connect(Number(url.port), url.hostname);
  await once(socket, "connect");
  socket.write(
    `GET /_next/webpack-hmr HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${authorization ? `Authorization: ${authorization}\r\n` : ""}\r\n`,
  );
  const [chunk] = await once(socket, "data");
  socket.destroy();
  return String(chunk);
}
function requestWithHeaders(address: string, headers: Record<string, string>) {
  return new Promise<Response>((resolve, reject) => {
    const request = httpRequest(address, { headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () =>
        resolve(
          new Response(Buffer.concat(chunks).toString("utf8"), {
            status: response.statusCode ?? 502,
          }),
        ),
      );
    });
    request.on("error", reject);
    request.end();
  });
}
it("protects the proxy including API aliases and websocket upgrades", async () => {
  let calls = 0;
  const upstream = createServer((_request, response) => {
    calls++;
    response.end("private");
  });
  upstream.on("upgrade", (_request, socket) => {
    calls++;
    socket.end("HTTP/1.1 101 Switching Protocols\r\n\r\n");
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  cleanups.push(
    () => new Promise<void>((resolve) => upstream.close(() => resolve())),
  );
  const address = upstream.address();
  if (!address || typeof address === "string")
    throw new Error("Owned port required");
  const url = `http://127.0.0.1:${address.port}`;
  const proxy = await studioProxy(url, url, url, {
    authorize: localAuthorization(keys),
  });
  cleanups.push(proxy.close);
  for (const route of [
    "/studio",
    "/admin",
    "/servinexa-api/api/v1/control/auth/config",
    "/admin/servinexa-api/control/api/auth/config",
  ]) {
    expect((await fetch(proxy.url + route)).status).toBe(401);
  }
  expect(await upgradeStatus(proxy.url)).toContain("401");
  expect(calls).toBe(0);
  expect(
    (await fetch(proxy.url + "/studio", { headers: { authorization: basic } }))
      .status,
  ).toBe(200);
  expect(await upgradeStatus(proxy.url, basic)).toContain("101");
});
it.each([true, false])(
  "keeps the frontend username/password gate enabled unless explicitly disabled (%s)",
  async (browserAuth) => {
    const root = directory();
    const login = path.join(root, "login.json");
    writeFileSync(login, JSON.stringify(keys), { mode: 0o600 });
    const child: ChildProcess = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(path.resolve("scripts/local-rent-tenant.ts")).href,
        "--input-type=module",
        "-e",
        `import http from 'node:http'; const server=http.createServer((q,s)=>s.end('private')); server.on('upgrade',(q,s)=>s.end('HTTP/1.1 101 Switching Protocols\\r\\n\\r\\n')); server.listen(0,'127.0.0.1',()=>console.log(server.address().port));`,
      ],
      {
        env: {
          ...process.env,
          SERVINEXA_RENT_FRONTEND_LOGIN: login,
          SERVINEXA_RENT_FRONTEND_BROWSER_AUTH: String(browserAuth),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    cleanups.push(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
        await once(child, "exit");
      }
    });
    const [output] = await once(child.stdout!, "data");
    const url = `http://127.0.0.1:${String(output).trim()}`;
    expect((await fetch(url + "/studio")).status).toBe(browserAuth ? 401 : 200);
    expect(
      (await fetch(url + "/servinexa-api/control/api/auth/config")).status,
    ).toBe(browserAuth ? 401 : 200);
    expect(await upgradeStatus(url)).toContain(browserAuth ? "401" : "101");
    expect(
      (await fetch(url, { headers: { authorization: basic } })).status,
    ).toBe(200);
    expect(await upgradeStatus(url, basic)).toContain("101");
  },
);

it("guards automatic frontend hosts before rewriting and replaces untrusted forwarded authority", async () => {
  const root = directory();
  const login = path.join(root, "login.json");
  writeFileSync(login, JSON.stringify(keys), { mode: 0o600 });
  const child = spawn(
    process.execPath,
    [
      "--import",
      pathToFileURL(path.resolve("scripts/local-rent-tenant.ts")).href,
      "--input-type=module",
      "-e",
      `import http from 'node:http'; const server=http.createServer((q,s)=>s.end(JSON.stringify(q.headers))); server.on('upgrade',(q,s)=>s.end('HTTP/1.1 101 Switching Protocols\\r\\n\\r\\n')); server.listen(0,'127.0.0.1',()=>console.log(server.address().port));`,
    ],
    {
      env: {
        ...process.env,
        SERVINEXA_RENT_FRONTEND_LOGIN: login,
        SERVINEXA_RENT_FRONTEND_BROWSER_AUTH: "false",
        SERVINEXA_RENT_FRONTEND_AUTO_LOGIN: "true",
        SERVINEXA_RENT_FRONTEND_FORWARDING_KEY: "owned-fixture-proof",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await once(child, "exit");
    }
  });
  const [output] = await once(child.stdout!, "data");
  const url = `http://127.0.0.1:${String(output).trim()}`;
  const host = new URL(url).host;
  const denied = await requestWithHeaders(
    url + "/servinexa-api/control/api/auth/config",
    {
      host: "attacker.invalid:35832",
      "x-forwarded-host": host,
    },
  );
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({
    error: "LOCAL_PREVIEW_ORIGIN_REQUIRED",
  });
  const allowed = await fetch(url, {
    headers: {
      origin: url,
      "x-forwarded-host": "attacker.invalid:35832",
      forwarded: "host=attacker.invalid",
      "x-forwarded-proto": "https",
      "x-servinexa-local-preview-forwarding": "untrusted-client-proof",
    },
  });
  expect(allowed.status).toBe(200);
  const headers = await allowed.json();
  expect(headers["x-forwarded-host"]).toBe(host);
  expect(headers["x-forwarded-proto"]).toBe("http");
  expect(headers["x-servinexa-local-preview-forwarding"]).toBe(
    "owned-fixture-proof",
  );
  expect(headers).not.toHaveProperty("forwarded");
  expect(
    await upgradeStatus(url, undefined, "attacker.invalid:35832"),
  ).toContain("403");
  expect(await upgradeStatus(url, undefined, host)).toContain("101");
});

it.runIf(process.env.SERVINEXA_RENT_RUNNER_SMOKE === "true")(
  "starts privately without handoffs and preserves draft, keys and unknown journal fences on restart",
  async () => {
    const root = directory();
    const frontendTypes = readFileSync("web/next-env.d.ts", "utf8");
    const frontendConfig = readFileSync("web/tsconfig.json", "utf8");
    const readyFile = path.join(root, "ready.json");
    const runner = pathToFileURL(
      path.resolve("scripts/local-rent-tenant.ts"),
    ).href;
    const launch = async (
      studioPort?: number,
      browserAuth = true,
      autoLogin = false,
    ) => {
      let diagnostics = "";
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import {runLocalRentTenant} from ${JSON.stringify(runner)}; runLocalRentTenant(${JSON.stringify({ studioPort, browserAuth, autoLogin })}).catch(e=>{ console.error(e.message); process.exitCode=1; });`,
        ],
        {
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            NODE_ENV: "development",
            SERVINEXA_RENT_LOCAL_DIRECTORY: root,
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      child.stdout?.on("data", (chunk: Buffer) => {
        diagnostics += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        diagnostics += chunk.toString();
      });
      const close = async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = once(child, "exit");
        child.kill("SIGTERM");
        await exited;
      };
      cleanups.push(close);
      for (let attempt = 0; attempt < 300; attempt++) {
        if (existsSync(readyFile))
          return {
            child,
            close,
            diagnostics: () => diagnostics,
            ready: JSON.parse(privateFile(readyFile)) as {
              api: string;
              studio: string;
              frontend: string;
              applicationId: string;
              postgresPort: number;
            },
          };
        if (child.exitCode !== null)
          throw new Error("Owned synthetic runner failed: " + diagnostics);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error(
        "Owned synthetic runner readiness timed out: " + diagnostics,
      );
    };
    const first = await launch();
    const login = JSON.parse(
      privateFile(path.join(root, "login.json")),
    ) as typeof keys;
    expect(
      JSON.parse(privateFile(path.join(root, "connection-info.json"))),
    ).toEqual({
      api_url: first.ready.api,
      studio_url: first.ready.studio,
      application_id: first.ready.applicationId,
    });
    expect(privateFile(path.join(root, "local-access.txt"))).toBe(
      login.accessToken,
    );
    expect(privateFile(path.join(root, "unlinked-access.txt"))).toBe(
      login.unlinkedAccessToken,
    );
    const key = privateFile(path.join(root, "execution.key"));
    const primary = { authorization: "Bearer " + login.accessToken };
    const unlinked = { authorization: "Bearer " + login.unlinkedAccessToken };
    const operationPath = `/api/v1/control/studio/apps/${first.ready.applicationId}/operation-runs`;
    const duplicate = spawn(
      process.execPath,
      ["scripts/local-rent-tenant.ts"],
      {
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          SERVINEXA_RENT_LOCAL_DIRECTORY: root,
          NODE_ENV: "development",
        },
        stdio: "ignore",
      },
    );
    expect((await once(duplicate, "exit"))[0]).toBe(1);
    expect(
      (await fetch(first.ready.api + "/health", { headers: primary })).status,
    ).toBe(200);
    for (const base of [
      first.ready.api,
      first.ready.frontend,
      new URL(first.ready.studio).origin,
    ]) {
      for (const route of [
        "/health",
        "/studio",
        "/api/v1/control/auth/config",
        "/servinexa-api/api/v1/control/auth/config",
      ]) {
        const response = await fetch(base + route);
        expect(response.status).toBe(401);
        expect(await response.text()).not.toContain(login.accessToken);
      }
      expect(await upgradeStatus(base)).toContain("401");
    }
    expect(
      (
        await fetch(first.ready.api + "/api/v1/control/auth/config", {
          headers: unlinked,
        })
      ).status,
    ).toBe(401);
    expect(
      (await fetch(first.ready.frontend + "/studio", { headers: unlinked }))
        .status,
    ).toBe(401);
    expect(
      (await fetch(first.ready.api + "/health", { headers: unlinked })).status,
    ).toBe(200);
    const config = await fetch(
      first.ready.api + "/api/v1/control/auth/config",
      { headers: primary },
    );
    expect(config.status).toBe(200);
    expect(
      ((await config.json()) as { local_credential: string }).local_credential,
    ).toBe(login.accessToken);
    const policy = await fetch(first.ready.api + operationPath, {
      headers: primary,
    });
    expect(policy.status).toBe(200);
    expect(await policy.json()).toMatchObject({
      enabled: false,
      automatic_execution: false,
    });
    expect(
      (await fetch(first.ready.api + operationPath, { headers: unlinked }))
        .status,
    ).toBe(200);
    const { definition, capabilities, canvas } = JSON.parse(
      readFileSync("demos/rent-service.studio.json", "utf8"),
    );
    const proxyOrigin = new URL(first.ready.studio).origin;
    for (const base of [first.ready.api, proxyOrigin + "/servinexa-api"]) {
      const workspace = new ControlClient(login.accessToken, base);
      expect(await workspace.identity()).toMatchObject({
        tenant_id: "default",
        role: "admin",
      });
      expect(await workspace.request("/platform/onboarding")).toMatchObject({
        profile: { name: "Local fixture" },
        production_configured: false,
        production_allowed: false,
        documents_configured: false,
      });
      expect(await workspace.applications()).toMatchObject({
        items: [expect.objectContaining({ id: first.ready.applicationId })],
      });
    }
    expect(
      (
        await fetch(proxyOrigin + "/servinexa-api/api/v1/control/auth/config", {
          headers: unlinked,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(proxyOrigin + "/servinexa-api" + operationPath, {
          headers: unlinked,
        })
      ).status,
    ).toBe(200);
    const refusedRun = await fetch(
      first.ready.api + operationPath + "/" + "f".repeat(32),
      {
        method: "POST",
        headers: { ...primary, "content-type": "application/json" },
        body: JSON.stringify({
          document: { definition, capabilities, canvas },
          operation: "create",
        }),
      },
    );
    expect(refusedRun.status).toBe(503);
    expect(await refusedRun.json()).toEqual({
      error: "PRIVATE_RENT_HANDOFF_REQUIRED",
    });
    const connect = (port: number) =>
      new Pool({
        host: "127.0.0.1",
        port,
        database: "postgres",
        user: "servinexa_rent_local",
        password: privateFile(path.join(root, "postgres-password")),
        ssl: false,
      });
    const db = connect(first.ready.postgresPort);
    try {
      const scram = await db.query(
        "SELECT rolpassword LIKE 'SCRAM-SHA-256$%' AS scram FROM pg_authid WHERE rolname=current_user",
      );
      expect(scram.rows[0].scram).toBe(true);
      expect(
        (await db.query("SELECT count(*)::int AS count FROM studio_drafts"))
          .rows[0].count,
      ).toBe(1);
      expect(
        (await db.query("SELECT count(*)::int AS count FROM studio_versions"))
          .rows[0].count,
      ).toBe(0);
      await db.query(`INSERT INTO runtime_conversations(id,tenant_id,actor_id,execution_id,definition,definition_digest,capabilities,state,revision,created_at,updated_at)
        VALUES('restart-probe','default','admin','restart-probe','{}','digest','[]','{}',1,1,1)`);
      await db.query(`INSERT INTO runtime_invocations(id,tenant_id,conversation_id,idempotency_key,request,request_digest,status,attempts,receipts,created_at,updated_at)
        VALUES('restart-probe','default','restart-probe','restart-probe','{}','digest','unknown',1,'[]',1,1)`);
    } finally {
      await db.end();
    }
    await first.close();
    expect(readFileSync("web/next-env.d.ts", "utf8")).toBe(frontendTypes);
    expect(readFileSync("web/tsconfig.json", "utf8")).toBe(frontendConfig);
    for (const address of [first.ready.api, first.ready.frontend, proxyOrigin])
      await expect(
        fetch(address, { signal: AbortSignal.timeout(1000) }),
      ).rejects.toThrow();
    expect(existsSync(path.join(root, "connection-info.json"))).toBe(false);
    expect(existsSync(path.join(root, "runner.lock"))).toBe(false);
    expect(existsSync(path.join(root, "postgres", "postmaster.pid"))).toBe(
      false,
    );
    const second = await launch(
      Number(new URL(first.ready.studio).port),
      false,
    );
    expect(second.ready.studio).toBe(first.ready.studio);
    for (const address of [
      second.ready.frontend,
      new URL(second.ready.studio).origin,
    ]) {
      expect((await fetch(address + "/studio")).status).toBe(200);
      for (const prefix of ["/api/v1/control", "/control/api"]) {
        const config = await fetch(
          address + "/servinexa-api" + prefix + "/auth/config",
        );
        expect(config.status).toBe(200);
        expect(await config.json()).not.toHaveProperty("local_credential");
        const denied = await fetch(
          address + "/servinexa-api" + prefix + "/platform/me",
        );
        expect(denied.status).toBe(401);
        expect(denied.headers.get("www-authenticate")).toBeNull();
        const identity = await fetch(
          address + "/servinexa-api" + prefix + "/platform/me",
          {
            headers: primary,
          },
        );
        expect(identity.status).toBe(200);
        expect(await identity.text()).not.toContain(login.accessToken);
      }
    }
    expect(second.ready.applicationId).toBe(first.ready.applicationId);
    expect(privateFile(path.join(root, "execution.key"))).toBe(key);
    expect(JSON.parse(privateFile(path.join(root, "login.json")))).toEqual(
      login,
    );
    const restarted = connect(second.ready.postgresPort);
    expect(privateFile(path.join(root, "local-access.txt"))).toBe(
      login.accessToken,
    );
    expect(privateFile(path.join(root, "unlinked-access.txt"))).toBe(
      login.unlinkedAccessToken,
    );
    try {
      expect(
        (
          await restarted.query(
            "SELECT count(*)::int AS count FROM studio_drafts",
          )
        ).rows[0].count,
      ).toBe(1);
      expect(
        (
          await restarted.query(
            "SELECT count(*)::int AS count FROM studio_versions",
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        (
          await restarted.query(
            "SELECT status,attempts FROM runtime_invocations WHERE id='restart-probe'",
          )
        ).rows[0],
      ).toEqual({ status: "unknown", attempts: 1 });
    } finally {
      await restarted.end();
    }
    for (const diagnostics of [first.diagnostics(), second.diagnostics()]) {
      expect(diagnostics).not.toContain(login.password);
      expect(diagnostics).not.toContain(login.accessToken);
      expect(diagnostics).not.toContain(login.unlinkedAccessToken);
      expect(diagnostics).not.toContain(key);
    }
    await second.close();
    expect(readFileSync("web/next-env.d.ts", "utf8")).toBe(frontendTypes);
    expect(readFileSync("web/tsconfig.json", "utf8")).toBe(frontendConfig);
    for (const address of [
      second.ready.api,
      second.ready.frontend,
      new URL(second.ready.studio).origin,
    ])
      await expect(
        fetch(address, { signal: AbortSignal.timeout(1000) }),
      ).rejects.toThrow();
    const automatic = await launch(
      Number(new URL(first.ready.studio).port),
      false,
      true,
    );
    expect(automatic.ready.applicationId).toBe(first.ready.applicationId);
    const automaticOrigin = new URL(automatic.ready.studio).origin;
    expect((await fetch(automatic.ready.studio)).status).toBe(200);
    const automaticConfig = await fetch(
      automaticOrigin + "/servinexa-api/api/v1/control/auth/config",
    );
    expect(automaticConfig.headers.get("cache-control")).toBe("no-store");
    const { local_credential: previewCredential } =
      (await automaticConfig.json()) as { local_credential: string };
    expect(previewCredential).toMatch(
      /^fixture-studio-admin-[A-Za-z0-9_-]{40}$/,
    );
    expect(previewCredential).not.toBe(login.accessToken);
    const previewHeaders = { authorization: "Bearer " + previewCredential };
    for (const address of [
      automatic.ready.api,
      automatic.ready.frontend + "/servinexa-api",
      automaticOrigin + "/servinexa-api",
    ]) {
      const denied = await requestWithHeaders(
        address + "/api/v1/control/auth/config",
        {
          host: "attacker.invalid:35832",
          "x-forwarded-host": new URL(address).host,
        },
      );
      expect(denied.status).toBe(403);
      expect(await denied.text()).not.toContain(previewCredential);
    }
    const frontendConfigResponse = await fetch(
      automatic.ready.frontend + "/servinexa-api/api/v1/control/auth/config",
      {
        headers: {
          origin: automatic.ready.frontend,
          "x-forwarded-host": "attacker.invalid:35832",
        },
      },
    );
    expect(frontendConfigResponse.status).toBe(200);
    expect(await frontendConfigResponse.json()).toMatchObject({
      local_credential: previewCredential,
    });
    for (const prefix of ["/api/v1/control", "/control/api"]) {
      const base = automaticOrigin + "/servinexa-api" + prefix;
      const me = await fetch(base + "/platform/me", {
        headers: previewHeaders,
      });
      expect(me.status).toBe(200);
      expect(await me.json()).toMatchObject({
        tenant_id: "default",
        role: "admin",
      });
      for (const method of ["GET", "POST"]) {
        const denied = await fetch(
          base + `/studio/apps/${automatic.ready.applicationId}/operation-runs`,
          { method, headers: previewHeaders },
        );
        expect(denied.status).toBe(401);
        const encoded = await fetch(
          base +
            `/studio/apps/${automatic.ready.applicationId}/operation-r%75ns`,
          { method, headers: previewHeaders },
        );
        expect(encoded.status).toBe(401);
      }
      for (const headers of [
        { origin: "https://attacker.invalid" },
        { "sec-fetch-site": "cross-site" },
      ]) {
        const denied = await fetch(base + "/auth/config", { headers });
        expect(denied.status).toBe(403);
        expect(await denied.text()).not.toContain(previewCredential);
      }
    }
    expect(JSON.parse(privateFile(path.join(root, "login.json")))).toEqual(
      login,
    );
    expect(automatic.diagnostics()).not.toContain(previewCredential);
    await automatic.close();
    expect(readFileSync("web/next-env.d.ts", "utf8")).toBe(frontendTypes);
    expect(readFileSync("web/tsconfig.json", "utf8")).toBe(frontendConfig);
  },
  240000,
);

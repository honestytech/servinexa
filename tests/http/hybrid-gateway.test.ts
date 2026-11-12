import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkServerIdentity } from "node:tls";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { parseJson, PythonFloat } from "@servinexa/contracts";
import {
  validateHybridGatewayPolicy,
  type HybridGatewayPolicy,
} from "@servinexa/runtime";
import { createHybridGateway } from "../../scripts/hybrid/gateway.ts";

let directory: string, keyPath: string, certificatePath: string;
beforeAll(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "servinexa-gateway-")));
  keyPath = join(directory, "tls.key");
  certificatePath = join(directory, "tls.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-keyout",
      keyPath,
      "-out",
      certificatePath,
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  chmodSync(certificatePath, 0o600);
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

type Credentials = { cookie: string; csrf: string };
async function fixture(limits: Partial<HybridGatewayPolicy> = {}) {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SERVINEXA_GATEWAY_APPROVED", "owned-gateway");
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string")
    throw new Error("Owned port required");
  const port = address.port;
  await new Promise<void>((done) => listener.close(() => done()));
  const origin = "https://127.0.0.1:" + port;
  const home = mkdtempSync(join(directory, "peer-"));
  const packageRoot = join(home, "immutable");
  const data = join(home, "data");
  mkdirSync(packageRoot, { mode: 0o700 });
  mkdirSync(data, { mode: 0o700 });
  const file = (name: string, contents: string) => {
    const path = join(home, name);
    writeFileSync(path, contents, { mode: 0o600 });
    return path;
  };
  const now = Math.floor(Date.now() / 1000);
  const policy = validateHybridGatewayPolicy({
    kind: "servinexa.public-peer-gateway/1",
    approvalRef: "owned-public-channel",
    approvedBy: "independent-owner",
    approvedAt: now - 60,
    expiresAt: now + 600,
    origin,
    peerMode: "anonymous-verified-phone",
    maxSessions: 4,
    maxStoredSessions: 8,
    maxTombstones: 16,
    sessionSeconds: 300,
    requestsPerMinute: 100,
    startsPerMinute: 10,
    maxConcurrent: 2,
    ...limits,
  });
  const config = {
    schemaVersion: 1,
    deployment: "owned-gateway",
    origin,
    host: "127.0.0.1",
    port,
    directory: data,
    trustFile: file("trust.json", "{}"),
    templateFile: file("template.json", "{}"),
    policyFile: file("policy.json", "{}"),
    machineKeyFile: file("machine.pem", "private"),
    localConfigurationFile: file("local.json", "{}"),
    tlsKeyFile: keyPath,
    tlsCertificateFile: certificatePath,
    sessionKeyFile: file("session.key", randomBytes(32).toString("hex")),
    locale: "en",
  };
  const configurationPath = file("gateway.json", JSON.stringify(config));
  const calls: { operation: string; input: Record<string, unknown> }[] = [];
  const stages = new Map<string, number>();
  let effects = 0,
    failOpen = false,
    failExecute = false;
  let beforeInvoke: (() => Promise<void>) | undefined;
  let interactionOverride: Record<string, unknown> | undefined;
  const ports = {
    inspect: () => ({
      scope: {
        tenantId: "owned",
        applicationId: "owned",
        runtimeId: "owned",
        environment: "production" as const,
      },
      gateway: policy,
    }),
    invoke: async (args: string[]) => {
      await beforeInvoke?.();
      const statePath = args[1]!;
      const operation = parseJson(
        readFileSync(args[4]!, "utf8"),
      ) as (typeof calls)[number];
      calls.push(operation);
      if (operation.operation === "open" && failOpen) {
        failOpen = false;
        throw new Error("Owned unavailable admission; not a successful open");
      }
      let stage = stages.get(statePath) ?? 0;
      if (operation.operation === "input") stage = 1;
      if (operation.operation === "confirm") stage = 2;
      if (operation.operation === "phone" && operation.input.value) {
        stage = operation.input.value === "123456" ? 4 : 3;
      }
      if (operation.operation === "execute" && stage === 4) {
        effects++;
        stage = 5;
      }
      stages.set(statePath, stage);
      if (operation.operation === "execute" && failExecute) {
        failExecute = false;
        throw new Error("Owned disconnected response");
      }
      return {
        command: "web-chat",
        status: stage === 5 ? "completed" : "waiting",
        conversationId: "private-conversation",
        sessionSecret: "private-session-secret",
        conversationExpiresAt: now + 300,
        revision: calls.length,
        interaction:
          interactionOverride ??
          (stage === 0
            ? {
                type: "menu",
                message: "Owned menu",
                choices: [{ id: "1", label: "Owned action", enabled: true }],
              }
            : {
                type: stage === 5 ? "end" : "confirm",
                message: "Owned action",
              }),
        pending:
          stage > 0 && stage < 5
            ? {
                invocationId: "private-invocation",
                inputDigest: "a".repeat(64),
              }
            : null,
        phone:
          stage >= 2 && stage < 5
            ? {
                step: stage === 2 ? "phone" : stage === 3 ? "code" : "approved",
                error:
                  operation.operation === "phone" &&
                  operation.input.value === "000000"
                    ? "invalid"
                    : null,
              }
            : null,
        permissionExpiresAt: stage === 4 ? now + 60 : null,
        invocationStatus:
          stage === 5 && operation.operation !== "execute" ? "unknown" : null,
        usage: null,
        executionPlacement: "customer-runtime",
        runtimePid: process.pid,
      };
    },
  };
  const start = () =>
    createHybridGateway({ configurationPath, packageRoot, fixture: ports });
  const gateway = await start();
  const send = async (
    path: string,
    method = "GET",
    value?: unknown,
    credentials?: Credentials,
    headers: Record<string, string> = {},
  ) =>
    new Promise<{
      status: number;
      body: Record<string, unknown>;
      text: string;
      headers: IncomingHttpHeaders;
    }>((resolve, reject) => {
      const source =
        value === undefined
          ? undefined
          : typeof value === "string"
            ? value
            : JSON.stringify(value);
      const req = request(
        origin + path,
        {
          method,
          ca: readFileSync(certificatePath),
          checkServerIdentity: (_hostname, certificate) =>
            checkServerIdentity("127.0.0.1", certificate),
          headers: {
            origin,
            ...(source ? { "content-type": "application/json" } : {}),
            ...(credentials
              ? { cookie: credentials.cookie, "x-csrf-token": credentials.csrf }
              : {}),
            ...headers,
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
          response.once("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            resolve({
              status: response.statusCode!,
              text,
              body: response.headers["content-type"]?.startsWith(
                "application/json",
              )
                ? JSON.parse(text)
                : {},
              headers: response.headers,
            });
          });
        },
      );
      req.once("error", reject);
      req.end(source);
    });
  const peer = async () => {
    const result = await send("/session");
    expect(result.status).toBe(200);
    const cookie = result.headers["set-cookie"]![0]!;
    expect(cookie).toContain("Secure; HttpOnly; SameSite=Strict");
    return {
      cookie: cookie.split(";")[0]!,
      csrf: String(result.body.csrfToken),
    };
  };
  const operate = (
    credentials: Credentials,
    sequence: number,
    operation: string,
    input: unknown = {},
  ) => send("/operation", "POST", { sequence, operation, input }, credentials);
  return {
    ...gateway,
    start,
    send,
    peer,
    operate,
    calls,
    config,
    configurationPath,
    packageRoot,
    policy,
    get effects() {
      return effects;
    },
    get failOpen() {
      return failOpen;
    },
    set failOpen(value: boolean) {
      failOpen = value;
    },
    get failExecute() {
      return failExecute;
    },
    set failExecute(value: boolean) {
      failExecute = value;
    },
    get beforeInvoke() {
      return beforeInvoke;
    },
    set beforeInvoke(value: (() => Promise<void>) | undefined) {
      beforeInvoke = value;
    },
    get interactionOverride() {
      return interactionOverride;
    },
    set interactionOverride(value: Record<string, unknown> | undefined) {
      interactionOverride = value;
    },
  };
}

test("public peers require exact origin and CSRF, reject operator authority and cannot select local paths", async () => {
  const gateway = await fixture();
  try {
    const root = await gateway.send("/");
    expect(root.headers["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(root.text).toContain('src="/gateway.js"');
    const a = await gateway.peer(),
      b = await gateway.peer();
    expect(a.cookie).not.toBe(b.cookie);
    expect(
      (
        await gateway.send("/session", "GET", undefined, undefined, {
          origin: "https://unapproved.example",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await gateway.send(
          "/operation",
          "POST",
          { sequence: 1, operation: "open", input: {} },
          a,
          { host: "unapproved.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (await gateway.operate({ ...a, csrf: b.csrf }, 1, "open")).status,
    ).toBe(403);
    expect(
      (await gateway.operate(a, 1, "reconcile", { success: true })).status,
    ).toBe(400);
    expect(
      (await gateway.operate(a, 1, "open", { stateFile: "../other.json" }))
        .status,
    ).toBe(400);
    expect((await gateway.operate(a, 1, "open", null)).status).toBe(400);
    expect(
      (
        await gateway.send(
          "/operation",
          "POST",
          '{"sequence":1,"sequence":2,"operation":"open","input":{}}',
          a,
        )
      ).status,
    ).toBe(400);
    const opened = await gateway.operate(a, 1, "open");
    expect(opened.status).toBe(200);
    expect(opened.text).not.toMatch(
      /private-session-secret|private-invocation|private-conversation|runtimePid|inputDigest/,
    );
    expect((await gateway.operate(b, 1, "open")).status).toBe(200);
    expect(gateway.calls).toHaveLength(2);
    expect(
      readdirSync(join(gateway.config.directory, "sessions")).filter((name) =>
        name.endsWith(".json"),
      ),
    ).toHaveLength(2);
  } finally {
    await gateway.close();
  }
});

test("explicit confirmation derives the exact invocation and actual phone steps; completed retries never dispatch twice", async () => {
  const gateway = await fixture();
  try {
    const peer = await gateway.peer();
    await gateway.operate(peer, 1, "open");
    expect(
      (
        await gateway.operate(peer, 2, "confirm", {
          confirmed: true,
          invocationId: "caller",
        })
      ).status,
    ).toBe(400);
    await gateway.operate(peer, 2, "input", {
      event: { type: "selection", choice_id: "1" },
    });
    const confirmed = await gateway.operate(peer, 3, "confirm", {
      confirmed: true,
    });
    expect(confirmed.body.view).toMatchObject({ phone: { step: "phone" } });
    expect(
      gateway.calls.find((call) => call.operation === "confirm")!.input,
    ).toEqual({
      confirmed: true,
      invocationId: "private-invocation",
      inputDigest: "a".repeat(64),
    });
    await gateway.operate(peer, 4, "phone", { value: "+447700900123" });
    expect(
      (await gateway.operate(peer, 5, "phone", { value: "000000" })).body.view,
    ).toMatchObject({ phone: { error: "invalid" }, permissionReady: false });
    expect(
      (await gateway.operate(peer, 6, "phone", { value: "123456" })).body.view,
    ).toMatchObject({ permissionReady: true });
    const executed = await gateway.operate(peer, 7, "execute");
    expect(executed.status).toBe(200);
    expect(gateway.effects).toBe(1);
    expect((await gateway.operate(peer, 7, "execute")).body).toEqual(
      executed.body,
    );
    expect(gateway.effects).toBe(1);
    expect((await gateway.operate(peer, 7, "status")).status).toBe(409);
    expect(
      readdirSync(join(gateway.config.directory, "sessions")).some((name) =>
        name.includes(".operation."),
      ),
    ).toBe(false);
    expect(
      readFileSync(
        join(gateway.config.directory, "gateway-index.json"),
        "utf8",
      ),
    ).not.toContain("123456");
  } finally {
    await gateway.close();
  }
});

test("restart retains peer/replay fences; failed opens and uncertain effects have status-only recovery without caller success", async () => {
  const gateway = await fixture();
  let active = gateway;
  try {
    const peer = await gateway.peer();
    gateway.failOpen = true;
    expect((await gateway.operate(peer, 1, "open")).status).toBe(503);
    expect(
      (await gateway.send("/session", "DELETE", undefined, peer)).status,
    ).toBe(409);
    expect(
      (await gateway.send("/session", "GET", undefined, peer)).body
        .recoveryRequired,
    ).toBe(true);
    expect((await gateway.operate(peer, 1, "open")).status).toBe(200);
    await gateway.operate(peer, 2, "input", {
      event: { type: "selection", choice_id: "1" },
    });
    await gateway.operate(peer, 3, "confirm", { confirmed: true });
    await gateway.operate(peer, 4, "phone", { value: "+447700900123" });
    await gateway.operate(peer, 5, "phone", { value: "123456" });
    gateway.failExecute = true;
    expect((await gateway.operate(peer, 6, "execute")).status).toBe(503);
    await gateway.close();
    active = { ...gateway, ...(await gateway.start()) };
    const resumed = await gateway.send("/session", "GET", undefined, peer);
    expect(resumed.body).toMatchObject({
      started: true,
      sequence: 5,
      recoveryRequired: true,
    });
    expect(
      (await gateway.operate(peer, 6, "phone", { value: "123456" })).status,
    ).toBe(409);
    const recovered = await gateway.operate(peer, 6, "status");
    expect(recovered.body.view).toMatchObject({ invocationStatus: "unknown" });
    expect(gateway.effects).toBe(1);
    expect(
      (await gateway.send("/session", "DELETE", undefined, peer)).status,
    ).toBe(409);
  } finally {
    await active.close();
  }
});

test("public numeric input remains canonical and schema projections never serialize private numeric wrappers", async () => {
  const gateway = await fixture();
  try {
    gateway.interactionOverride = {
      type: "collect",
      message: "Enter an integer",
      input_schema: { type: "integer", minimum: new PythonFloat(0) },
    };
    const peer = await gateway.peer();
    const opened = await gateway.operate(peer, 1, "open");
    expect(opened.status).toBe(200);
    expect(opened.body.view).toMatchObject({
      interaction: { input_schema: { type: "integer" } },
    });
    const numeric = await gateway.send(
      "/operation",
      "POST",
      '{"sequence":2,"operation":"input","input":{"event":{"type":"value","value":9007199254740993}}}',
      peer,
    );
    expect(numeric.status).toBe(200);
    expect(
      (gateway.calls.at(-1)!.input.event as Record<string, unknown>).value,
    ).toBe(9007199254740993n);
    expect(
      (
        await gateway.operate(peer, 3, "input", {
          event: { type: "value", value: "9007199254740993" },
        })
      ).status,
    ).toBe(200);
    expect(
      (gateway.calls.at(-1)!.input.event as Record<string, unknown>).value,
    ).toBe(9007199254740993n);
  } finally {
    await gateway.close();
  }
});

test("public concurrency and retained-storage limits fail closed without losing evidence", async () => {
  const gateway = await fixture({
    maxSessions: 2,
    maxStoredSessions: 2,
    maxConcurrent: 1,
  });
  try {
    const a = await gateway.peer(),
      b = await gateway.peer();
    expect((await gateway.send("/session")).status).toBe(429);
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    gateway.beforeInvoke = async () => {
      entered();
      await waiting;
    };
    const first = gateway.operate(a, 1, "open");
    await started;
    expect((await gateway.operate(a, 1, "open")).status).toBe(409);
    expect((await gateway.operate(b, 1, "open")).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    gateway.beforeInvoke = undefined;
    expect((await gateway.operate(b, 1, "open")).status).toBe(200);
    expect(
      (await gateway.send("/session", "DELETE", undefined, a)).status,
    ).toBe(200);
    const c = await gateway.peer();
    expect((await gateway.operate(c, 1, "open")).body.error).toBe(
      "GATEWAY_RETENTION_CAPACITY",
    );
    expect(
      readdirSync(join(gateway.config.directory, "sessions")).filter((name) =>
        /^[a-f0-9]{64}\.json$/.test(name),
      ),
    ).toHaveLength(2);
  } finally {
    await gateway.close();
  }
});

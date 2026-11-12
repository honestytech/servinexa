import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
  X509Certificate,
} from "node:crypto";
import {
  constants,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { isAbsolute, join, resolve } from "node:path";
import {
  canonicalJson,
  digest,
  isNumeric,
  parseJson,
} from "@servinexa/contracts";
import { privateActionFile } from "./actions.ts";
import { inspectHybridWebChatGateway, runHybridWebChat } from "./runner.ts";
import { gatewayCss, gatewayHtml, gatewayJavascript } from "./gateway-page.ts";

type GatewayConfiguration = {
  schemaVersion: 1;
  deployment: string;
  origin: string;
  host: "127.0.0.1" | "0.0.0.0" | "::1" | "::";
  port: number;
  directory: string;
  trustFile: string;
  templateFile: string;
  policyFile: string;
  machineKeyFile: string;
  localConfigurationFile: string;
  tlsKeyFile: string;
  tlsCertificateFile: string;
  sessionKeyFile: string;
  brokerCertificateFile?: string;
  locale: "en" | "fr";
};
type PublicView = {
  status: string;
  invocationStatus: string | null;
  interaction: Record<string, unknown> | null;
  pending: boolean;
  phone: { step: string; error: string | null } | null;
  permissionReady: boolean;
};
type Peer = {
  createdAt: number;
  expiresAt: number;
  ipHash: string;
  csrf: string;
  sequence: number;
  opened: boolean;
  revision: number;
  pendingInvocation: { invocationId: string; inputDigest: string } | null;
  pending?: { sequence: number; digest: string; turnId: string };
  lastDigest?: string;
  view?: PublicView;
};
type Index = {
  version: 1;
  deployment: string;
  policyDigest: string;
  keyDigest: string;
  lastClock: number;
  peers: Record<string, Peer>;
  rates: Record<
    string,
    { startedAt: number; requests: number; starts: number }
  >;
};
function exact(value: unknown, fields: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === fields.sort().join(",")
  );
}
function privateDirectory(path: string) {
  if (!isAbsolute(path) || realpathSync(path) !== resolve(path))
    throw new Error("A canonical owner-private gateway directory is required");
  const stat = lstatSync(path);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.geteuid?.() ||
    stat.mode & 0o077
  )
    throw new Error("An owner-private gateway directory is required");
}
function writePrivate(path: string, value: string, replace = false) {
  const next = replace ? path + ".next" : path;
  const fd = openSync(
    next,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    writeFileSync(fd, value);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (replace) renameSync(next, path);
}
function tokenEqual(a: unknown, b: string): boolean {
  return (
    typeof a === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(a) &&
    a.length === b.length &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid gateway operation");
  return value as Record<string, unknown>;
}
function operationalJson(source: string): unknown {
  parseJson(source);
  return JSON.parse(source);
}
function publicView(result: Record<string, unknown>): PublicView {
  const interaction =
    result.interaction === null ? null : record(result.interaction);
  const visible: Record<string, unknown> | null = interaction
    ? {
        type: String(interaction.type),
        message: String(interaction.message),
        ...(Array.isArray(interaction.choices)
          ? {
              choices: interaction.choices.map((value) => {
                const choice = record(value);
                return {
                  id: String(choice.id),
                  label: String(choice.label),
                  enabled: choice.enabled === true,
                };
              }),
            }
          : {}),
        ...(interaction.input_schema
          ? {
              input_schema: {
                type: String(record(interaction.input_schema).type),
              },
            }
          : {}),
      }
    : null;
  if (interaction?.data && visible) {
    visible.data = Object.fromEntries(
      Object.entries(record(interaction.data))
        .slice(0, 64)
        .map(([key, value]) => [
          key,
          (typeof value === "string" ? value : canonicalJson(value)).slice(
            0,
            512,
          ),
        ]),
    );
  }
  const phone = result.phone ? record(result.phone) : null;
  return {
    status: String(result.status),
    invocationStatus:
      typeof result.invocationStatus === "string"
        ? result.invocationStatus
        : null,
    interaction: visible,
    pending: !!result.pending,
    phone: phone
      ? {
          step: String(phone.step),
          error:
            typeof phone.error === "string" &&
            ["invalid", "unavailable", "limited", "expired"].includes(
              phone.error,
            )
              ? phone.error
              : null,
        }
      : null,
    permissionReady:
      typeof result.permissionExpiresAt === "number" &&
      result.permissionExpiresAt > Date.now() / 1000,
  };
}
async function requestBody(request: IncomingMessage) {
  if (
    request.headers["content-type"] !== "application/json" ||
    request.headers["content-encoding"]
  )
    throw new Error("Invalid gateway content type");
  if (Number(request.headers["content-length"] ?? 0) > 8192)
    throw new Error("Gateway request too large");
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    length += Buffer.byteLength(chunk);
    if (length > 8192) throw new Error("Gateway request too large");
    chunks.push(Buffer.from(chunk));
  }
  const source = new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
  return record(parseJson(source));
}
export async function createHybridGateway(options: {
  configurationPath: string;
  packageRoot: string;
  fixture?: {
    inspect: typeof inspectHybridWebChatGateway;
    invoke: (...args: Parameters<typeof runHybridWebChat>) => Promise<unknown>;
  };
}) {
  if (options.fixture && process.env.NODE_ENV !== "test")
    throw new Error("Gateway fixture ports are test-only");
  const { packageRoot } = options;
  const config = operationalJson(
    privateActionFile(options.configurationPath, packageRoot),
  ) as GatewayConfiguration;
  const fields = [
    "schemaVersion",
    "deployment",
    "origin",
    "host",
    "port",
    "directory",
    "trustFile",
    "templateFile",
    "policyFile",
    "machineKeyFile",
    "localConfigurationFile",
    "tlsKeyFile",
    "tlsCertificateFile",
    "sessionKeyFile",
    "locale",
    ...(config.brokerCertificateFile === undefined
      ? []
      : ["brokerCertificateFile"]),
  ];
  if (
    !exact(config, fields) ||
    config.schemaVersion !== 1 ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(config.deployment) ||
    process.env.SERVINEXA_GATEWAY_APPROVED !== config.deployment ||
    !["127.0.0.1", "0.0.0.0", "::1", "::"].includes(config.host) ||
    !Number.isSafeInteger(config.port) ||
    config.port < 1024 ||
    config.port > 65535 ||
    !["en", "fr"].includes(config.locale)
  )
    throw new Error("Explicit approved gateway configuration required");
  privateDirectory(config.directory);
  if (
    resolve(config.directory) === resolve(packageRoot) ||
    resolve(config.directory).startsWith(resolve(packageRoot) + "/")
  )
    throw new Error("Gateway state must remain outside the immutable package");
  const inspect = options.fixture?.inspect ?? inspectHybridWebChatGateway;
  const invoke = options.fixture?.invoke ?? runHybridWebChat;
  const inspectionArgs: [string, string, string, string] = [
    config.trustFile,
    config.templateFile,
    config.policyFile,
    config.machineKeyFile,
  ];
  const { gateway: policy } = inspect(inspectionArgs, packageRoot);
  if (policy.origin !== config.origin)
    throw new Error("Exact signed public origin required");
  const certificate = privateActionFile(config.tlsCertificateFile, packageRoot);
  const host = new URL(config.origin).hostname.replace(/^\[|\]$/g, "");
  const identity = new X509Certificate(certificate);
  if (!(isIP(host) ? identity.checkIP(host) : identity.checkHost(host)))
    throw new Error("Gateway certificate does not match the approved origin");
  const keyText = privateActionFile(config.sessionKeyFile, packageRoot).trim();
  if (!/^[a-f0-9]{64}$(?![\s\S])/.test(keyText))
    throw new Error("A private stable gateway session key is required");
  const key = Buffer.from(keyText, "hex");
  const hash = (domain: string, value: string) =>
    createHmac("sha256", key)
      .update(domain + "\0" + value)
      .digest("hex");
  const indexPath = join(config.directory, "gateway-index.json");
  const sessions = join(config.directory, "sessions");
  if (!existsSync(sessions)) mkdirSync(sessions, { mode: 0o700 });
  privateDirectory(sessions);
  const lock = join(config.directory, "gateway.lock");
  mkdirSync(lock, { mode: 0o700 });
  let server: Server | undefined,
    failed = false,
    inFlight = 0;
  const busy = new Set<string>(),
    work = new Set<Promise<void>>();
  try {
    if (existsSync(indexPath + ".next"))
      throw new Error("Interrupted gateway index requires operator recovery");
    const policyDigest = digest(policy),
      keyDigest = createHash("sha256")
        .update("gateway.v1\0")
        .update(key)
        .digest("hex");
    const index: Index = existsSync(indexPath)
      ? (operationalJson(
          privateActionFile(indexPath, packageRoot, 32 * 1024 * 1024),
        ) as Index)
      : {
          version: 1,
          deployment: config.deployment,
          policyDigest,
          keyDigest,
          lastClock: 0,
          peers: {},
          rates: {},
        };
    if (
      !exact(index, [
        "version",
        "deployment",
        "policyDigest",
        "keyDigest",
        "lastClock",
        "peers",
        "rates",
      ]) ||
      index.version !== 1 ||
      index.deployment !== config.deployment ||
      index.policyDigest !== policyDigest ||
      index.keyDigest !== keyDigest ||
      !Number.isSafeInteger(index.lastClock) ||
      index.lastClock < 0 ||
      !index.peers ||
      Array.isArray(index.peers) ||
      !index.rates ||
      Array.isArray(index.rates) ||
      Object.keys(index.peers).length > policy.maxSessions ||
      Object.keys(index.rates).length > 4096 ||
      Object.entries(index.peers).some(
        ([id, peer]) =>
          !/^[a-f0-9]{64}$/.test(id) ||
          !peer ||
          !Number.isSafeInteger(peer.createdAt) ||
          !Number.isSafeInteger(peer.expiresAt) ||
          peer.expiresAt <= peer.createdAt ||
          !/^[a-f0-9]{64}$/.test(peer.ipHash) ||
          !tokenEqual(peer.csrf, peer.csrf) ||
          !Number.isSafeInteger(peer.sequence) ||
          peer.sequence < 0 ||
          typeof peer.opened !== "boolean" ||
          !Number.isSafeInteger(peer.revision) ||
          peer.revision < 0 ||
          (peer.pending &&
            (peer.pending.sequence !== peer.sequence + 1 ||
              !/^[a-f0-9]{64}$/.test(peer.pending.digest) ||
              typeof peer.pending.turnId !== "string")),
      ) ||
      Object.entries(index.rates).some(
        ([id, rate]) =>
          !/^[a-f0-9]{64}$/.test(id) ||
          !rate ||
          ![rate.startedAt, rate.requests, rate.starts].every(
            (value) => Number.isSafeInteger(value) && value >= 0,
          ),
      )
    )
      throw new Error("Retain the exact gateway index identity and policy");
    for (const name of readdirSync(sessions))
      if (/^[a-f0-9]{64}\.operation\.json$/.test(name))
        unlinkSync(join(sessions, name));
    const save = () => {
      try {
        writePrivate(indexPath, JSON.stringify(index), existsSync(indexPath));
        const fd = openSync(config.directory, "r");
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    };
    if (!existsSync(indexPath)) save();
    const current = () => {
      const now = Math.floor(Date.now() / 1000);
      if (
        failed ||
        existsSync(indexPath + ".next") ||
        now < index.lastClock ||
        now < policy.approvedAt ||
        now >= policy.expiresAt
      )
        throw new Error("Gateway unavailable");
      index.lastClock = now;
      return now;
    };
    const response = (
      reply: ServerResponse,
      status: number,
      value: unknown,
      type = "application/json; charset=utf-8",
    ) => {
      reply.writeHead(status, {
        "content-type": type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        "permissions-policy": "camera=(), microphone=(), geolocation=()",
        "strict-transport-security": "max-age=31536000",
      });
      reply.end(typeof value === "string" ? value : JSON.stringify(value));
    };
    const cookiePeer = (request: IncomingMessage) => {
      const cookies = (request.headers.cookie ?? "")
        .split(";")
        .map((v) => v.trim())
        .filter((v) => v.startsWith("__Host-svxpeer="));
      const token =
        cookies.length === 1 ? cookies[0]!.slice("__Host-svxpeer=".length) : "";
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
      const id = hash("gateway-peer/1", token),
        peer = index.peers[id];
      return peer && peer.expiresAt > current() ? { id, peer } : undefined;
    };
    const handle = async (request: IncomingMessage, reply: ServerResponse) => {
      const now = current();
      if (request.headers.host !== new URL(config.origin).host)
        return response(reply, 403, { error: "ORIGIN_REFUSED" });
      if (request.method === "GET" && request.url === "/")
        return response(
          reply,
          200,
          gatewayHtml(config.locale),
          "text/html; charset=utf-8",
        );
      if (request.method === "GET" && request.url === "/gateway.js")
        return response(
          reply,
          200,
          gatewayJavascript,
          "text/javascript; charset=utf-8",
        );
      if (request.method === "GET" && request.url === "/gateway.css")
        return response(reply, 200, gatewayCss, "text/css; charset=utf-8");
      const ipHash = hash(
        "gateway-ip/1",
        request.socket.remoteAddress ?? "unknown",
      );
      for (const [id, rate] of Object.entries(index.rates))
        if (now - rate.startedAt >= 60) delete index.rates[id];
      let rate = index.rates[ipHash];
      if (!rate) {
        if (Object.keys(index.rates).length >= 4096)
          return response(reply, 429, { error: "GATEWAY_BUSY" });
        rate = index.rates[ipHash] = { startedAt: now, starts: 0, requests: 0 };
      }
      if (++rate.requests > policy.requestsPerMinute)
        return response(reply, 429, { error: "GATEWAY_RATE_LIMIT" });
      if (request.method === "GET" && request.url === "/session") {
        if (
          request.headers["sec-fetch-site"] !== "same-origin" &&
          request.headers.origin !== config.origin
        )
          return response(reply, 403, { error: "ORIGIN_REFUSED" });
        let session = cookiePeer(request);
        if (!session) {
          for (const [id, peer] of Object.entries(index.peers))
            if (peer.expiresAt <= now) delete index.peers[id];
          if (
            Object.keys(index.peers).length >= policy.maxSessions ||
            ++rate.starts > policy.startsPerMinute
          )
            return response(reply, 429, { error: "GATEWAY_CAPACITY" });
          const token = randomBytes(32).toString("base64url"),
            id = hash("gateway-peer/1", token);
          if (
            index.peers[id] ||
            existsSync(join(sessions, id + ".json")) ||
            existsSync(join(sessions, id + ".tombstone.json"))
          )
            throw new Error("Gateway peer identity collision");
          const peer: Peer = {
            createdAt: now,
            expiresAt: Math.min(now + policy.sessionSeconds, policy.expiresAt),
            csrf: randomBytes(32).toString("base64url"),
            ipHash,
            sequence: 0,
            opened: false,
            revision: 0,
            pendingInvocation: null,
          };
          index.peers[id] = peer;
          session = { id, peer };
          reply.setHeader(
            "set-cookie",
            `__Host-svxpeer=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${peer.expiresAt - now}`,
          );
        }
        save();
        return response(reply, 200, {
          csrfToken: session.peer.csrf,
          sequence: session.peer.sequence,
          started: session.peer.opened,
          recoveryRequired: !!session.peer.pending,
          expiresAt: session.peer.expiresAt,
        });
      }
      if (request.method === "DELETE" && request.url === "/session") {
        const session = cookiePeer(request);
        if (
          !session ||
          request.headers.origin !== config.origin ||
          !tokenEqual(request.headers["x-csrf-token"], session.peer.csrf)
        )
          return response(reply, 403, { error: "PEER_REFUSED" });
        if (
          busy.has(session.id) ||
          session.peer.pending ||
          session.peer.view?.invocationStatus === "unknown"
        )
          return response(reply, 409, { error: "RECONCILIATION_REQUIRED" });
        delete index.peers[session.id];
        save();
        reply.setHeader(
          "set-cookie",
          "__Host-svxpeer=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
        );
        return response(reply, 200, { closed: true });
      }
      if (request.method !== "POST" || request.url !== "/operation")
        return response(reply, 404, { error: "NOT_FOUND" });
      const session = cookiePeer(request);
      if (
        !session ||
        request.headers.origin !== config.origin ||
        !tokenEqual(request.headers["x-csrf-token"], session.peer.csrf)
      )
        return response(reply, 403, { error: "PEER_REFUSED" });
      const { id, peer } = session;
      if (busy.has(id) || inFlight >= policy.maxConcurrent)
        return response(reply, 409, {
          error: "REQUEST_IN_PROGRESS",
          sequence: peer.sequence,
        });
      let body: Record<string, unknown>;
      try {
        body = await requestBody(request);
      } catch {
        return response(reply, 400, { error: "INVALID_REQUEST" });
      }
      if (busy.has(id) || inFlight >= policy.maxConcurrent)
        return response(reply, 409, {
          error: "REQUEST_IN_PROGRESS",
          sequence: peer.sequence,
        });
      if (
        !exact(body, ["sequence", "operation", "input"]) ||
        !Number.isSafeInteger(body.sequence) ||
        ![
          "open",
          "input",
          "confirm",
          "phone",
          "execute",
          "status",
          "recover",
        ].includes(String(body.operation))
      )
        return response(reply, 400, {
          error: "INVALID_OPERATION",
          sequence: peer.sequence,
        });
      const requestDigest = hash("gateway-operation/1", canonicalJson(body));
      if (
        body.sequence === peer.sequence &&
        peer.lastDigest === requestDigest &&
        peer.view
      )
        return response(reply, 200, {
          sequence: peer.sequence,
          view: peer.view,
        });
      if (
        body.sequence !== peer.sequence + 1 ||
        (peer.pending &&
          peer.pending.digest !== requestDigest &&
          !["status", "recover"].includes(String(body.operation)))
      )
        return response(reply, 409, {
          error: "SEQUENCE_CONFLICT",
          sequence: peer.sequence,
        });
      const op = String(body.operation);
      if (
        !body.input ||
        typeof body.input !== "object" ||
        Array.isArray(body.input)
      )
        return response(reply, 400, { error: "INVALID_INPUT" });
      const input = record(body.input);
      if (
        (!peer.opened &&
          op !== "open" &&
          !(peer.pending && ["status", "recover"].includes(op))) ||
        (peer.opened && op === "open" && !peer.pending)
      )
        return response(reply, 409, {
          error: "CONVERSATION_STATE",
          sequence: peer.sequence,
        });
      const turnId =
        peer.pending?.digest === requestDigest
          ? peer.pending.turnId
          : randomUUID();
      let operation: { operation: string; input: unknown } = {
        operation: op,
        input: {},
      };
      if (op === "input") {
        if (!exact(input, ["event"]))
          return response(reply, 400, { error: "INVALID_INPUT" });
        if (
          !input.event ||
          typeof input.event !== "object" ||
          Array.isArray(input.event)
        )
          return response(reply, 400, { error: "INVALID_INPUT" });
        const event = record(input.event);
        if (
          !(
            event.type === "selection" &&
            exact(event, ["type", "choice_id"]) &&
            typeof event.choice_id === "string" &&
            event.choice_id.length <= 128
          ) &&
          !(
            event.type === "value" &&
            exact(event, ["type", "value"]) &&
            (["string", "boolean"].includes(typeof event.value) ||
              isNumeric(event.value)) &&
            (typeof event.value !== "string" || event.value.length <= 4096)
          ) &&
          !(
            event.type === "confirmation" &&
            exact(event, ["type", "confirmed"]) &&
            event.confirmed === false
          )
        )
          return response(reply, 400, { error: "INVALID_INPUT" });
        const schema = peer.view?.interaction?.input_schema as
          { type?: string } | undefined;
        if (event.type === "value" && typeof event.value === "string") {
          if (
            schema?.type === "boolean" &&
            ["true", "false"].includes(event.value)
          )
            event.value = event.value === "true";
          else if (
            ["number", "integer"].includes(schema?.type ?? "") &&
            /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(event.value)
          )
            event.value = parseJson(event.value);
        }
        operation = {
          operation: op,
          input: { event, revision: peer.revision, turnId },
        };
      } else if (op === "confirm") {
        if (
          !exact(input, ["confirmed"]) ||
          input.confirmed !== true ||
          !peer.pendingInvocation
        )
          return response(reply, 400, { error: "EXACT_CONSENT_REQUIRED" });
        operation = {
          operation: op,
          input: { ...peer.pendingInvocation, confirmed: true },
        };
      } else if (op === "phone") {
        if (
          !exact(input, ["value"]) ||
          !(
            input.value === null ||
            (typeof input.value === "string" && input.value.length <= 64)
          )
        )
          return response(reply, 400, { error: "INVALID_PHONE_INPUT" });
        operation = { operation: op, input };
      } else if (!exact(input, []))
        return response(reply, 400, { error: "INVALID_INPUT" });
      busy.add(id);
      inFlight++;
      const statePath = join(sessions, id + ".json"),
        operationPath = join(sessions, id + ".operation.json");
      try {
        if (!existsSync(statePath)) {
          if (
            readdirSync(sessions).filter((name) =>
              /^[a-f0-9]{64}\.json$/.test(name),
            ).length >= policy.maxStoredSessions
          )
            return response(reply, 429, {
              error: "GATEWAY_RETENTION_CAPACITY",
              sequence: peer.sequence,
            });
          inspect(inspectionArgs, packageRoot);
          writePrivate(
            statePath,
            privateActionFile(config.templateFile, packageRoot, 1024 * 1024),
          );
        }
        peer.pending = {
          sequence: Number(body.sequence),
          digest: requestDigest,
          turnId,
        };
        save();
        if (existsSync(operationPath)) unlinkSync(operationPath);
        writePrivate(operationPath, canonicalJson(operation));
        let result = await invoke(
          [
            config.trustFile,
            statePath,
            config.policyFile,
            config.machineKeyFile,
            operationPath,
            config.localConfigurationFile,
            ...(config.brokerCertificateFile
              ? [config.brokerCertificateFile]
              : []),
          ],
          packageRoot,
        );
        if (op === "confirm") {
          unlinkSync(operationPath);
          writePrivate(
            operationPath,
            canonicalJson({ operation: "phone", input: { value: null } }),
          );
          result = await invoke(
            [
              config.trustFile,
              statePath,
              config.policyFile,
              config.machineKeyFile,
              operationPath,
              config.localConfigurationFile,
              ...(config.brokerCertificateFile
                ? [config.brokerCertificateFile]
                : []),
            ],
            packageRoot,
          );
        }
        const raw = record(result);
        peer.opened = true;
        peer.revision = Number(raw.revision);
        peer.pendingInvocation = raw.pending
          ? (record(raw.pending) as Peer["pendingInvocation"])
          : null;
        if (typeof raw.conversationExpiresAt === "number")
          peer.expiresAt = Math.min(peer.expiresAt, raw.conversationExpiresAt);
        peer.view = publicView(raw);
        peer.sequence = Number(body.sequence);
        peer.lastDigest = requestDigest;
        delete peer.pending;
        save();
        return response(reply, 200, {
          sequence: peer.sequence,
          view: peer.view,
        });
      } catch {
        return response(reply, 503, {
          error: "OPERATION_REFUSED",
          sequence: peer.sequence,
        });
      } finally {
        try {
          if (existsSync(operationPath)) unlinkSync(operationPath);
        } catch {
          failed = true;
        } finally {
          busy.delete(id);
          inFlight--;
        }
      }
    };
    server = createServer(
      {
        key: privateActionFile(config.tlsKeyFile, packageRoot, 8192),
        cert: certificate,
        minVersion: "TLSv1.2",
        maxHeaderSize: 8192,
      },
      (request, reply) => {
        const pending = handle(request, reply)
          .catch(() => {
            if (!reply.headersSent)
              response(reply, 503, { error: "GATEWAY_UNAVAILABLE" });
            else reply.destroy();
          })
          .finally(() => work.delete(pending));
        work.add(pending);
      },
    );
    server.maxConnections = policy.maxConcurrent * 8;
    server.headersTimeout = 5000;
    server.requestTimeout = 10000;
    server.setTimeout(65000);
    await new Promise<void>((ready, reject) => {
      server!.once("error", reject);
      server!.listen(config.port, config.host, ready);
    });
    return {
      server,
      origin: config.origin,
      close: async () => {
        await new Promise<void>((done) => server!.close(() => done()));
        await Promise.all(work);
        rmdirSync(lock);
      },
    };
  } catch (error) {
    server?.close();
    rmdirSync(lock);
    throw error;
  }
}
export async function runHybridGateway(args: string[], packageRoot: string) {
  if (args.length !== 1 || !args[0])
    throw new Error(
      "Gateway requires one external protected configuration path",
    );
  const gateway = await createHybridGateway({
    configurationPath: args[0],
    packageRoot,
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void gateway.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return { command: "gateway", status: "listening", origin: gateway.origin };
}

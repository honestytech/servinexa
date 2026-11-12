import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { createPublicKey, verify } from "node:crypto";
import {
  canonicalJson,
  digest,
  parseJson,
  parseInvocationRequest,
  validatePayload,
  signResult,
  type InvocationRequest,
  type Scalar,
  type InvocationResult,
} from "@servinexa/contracts";
import type { HybridPayload, HybridScope } from "@servinexa/runtime";
import { publicKeyId } from "./crypto.ts";

export type HybridActionConfiguration = {
  scope: HybridScope;
  payloadDigest: string;
  resultKey: string;
  machinePublicKey: string;
  credentials: Record<string, string>;
};
export type HybridActionProof = {
  keyId: string;
  signature: string;
  payload: {
    kind: "servinexa.machine-action/1";
    scope: HybridScope;
    enrollmentId: string;
    releaseDigest: string;
    invocationId: string;
    requestDigest: string;
    sequence: number;
    issuedAt: number;
    expiresAt: number;
  };
};
function exact(value: unknown, fields: string) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== fields.split(",").sort().join(",")
  )
    throw new Error("Invalid hybrid action record");
}
export function privateActionFile(
  path: string,
  packageRoot: string,
  maximum = 65536,
) {
  if (!isAbsolute(path) || resolve(path).startsWith(resolve(packageRoot) + "/"))
    throw new Error("External absolute private action file required");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.geteuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > maximum
    )
      throw new Error("Owner-private action file required");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
export function actionConfiguration(
  path: string,
  packageRoot: string,
  scope: HybridScope,
  payload: HybridPayload,
) {
  const config = parseJson(
    privateActionFile(path, packageRoot),
  ) as unknown as HybridActionConfiguration;
  exact(config, "scope,payloadDigest,resultKey,machinePublicKey,credentials");
  if (
    canonicalJson(config.scope) !== canonicalJson(scope) ||
    config.payloadDigest !== digest(payload) ||
    !/^[a-f0-9]{64}$/.test(config.resultKey) ||
    typeof config.machinePublicKey !== "string" ||
    config.machinePublicKey.length > 2048
  )
    throw new Error("Hybrid action configuration scope mismatch");
  const key = createPublicKey(config.machinePublicKey);
  if (
    key.asymmetricKeyType !== "ed25519" ||
    !config.machinePublicKey.startsWith("-----BEGIN PUBLIC KEY-----\n") ||
    key.export({ type: "spki", format: "pem" }).toString().trim() !==
      config.machinePublicKey.trim()
  )
    throw new Error("Machine Ed25519 key required");
  const references = [
    ...new Set(
      (payload.operations ?? []).map(
        (operation) => operation.credentialReference,
      ),
    ),
  ].sort();
  exact(config.credentials, references.join(","));
  if (
    Object.values(config.credentials).some(
      (path) => typeof path !== "string" || !isAbsolute(path),
    ) ||
    payload.operations?.some(
      (operation) => operation.machineKeyId !== publicKeyId(key),
    )
  )
    throw new Error("Unapproved machine key or credential");
  return { config, resultKey: Buffer.from(config.resultKey, "hex"), key };
}
export function authorizeMachineAction(
  proof: HybridActionProof,
  local: ReturnType<typeof actionConfiguration>,
  request: InvocationRequest,
  scope: HybridScope,
  enrollmentId: string,
  releaseDigest: string,
  previousSequence: number,
  now: number,
) {
  exact(proof, "keyId,signature,payload");
  exact(
    proof.payload,
    "kind,scope,enrollmentId,releaseDigest,invocationId,requestDigest,sequence,issuedAt,expiresAt",
  );
  const value = proof.payload;
  if (
    value.kind !== "servinexa.machine-action/1" ||
    canonicalJson(value.scope) !== canonicalJson(scope) ||
    value.enrollmentId !== enrollmentId ||
    value.releaseDigest !== releaseDigest ||
    value.invocationId !== request.invocation_id ||
    value.requestDigest !== digest(request) ||
    !Number.isSafeInteger(value.sequence) ||
    value.sequence <= previousSequence ||
    !Number.isSafeInteger(value.issuedAt) ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.issuedAt > now ||
    value.expiresAt <= now ||
    value.expiresAt - value.issuedAt > 60 ||
    proof.keyId !== publicKeyId(local.key) ||
    typeof proof.signature !== "string" ||
    !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(proof.signature) ||
    !verify(
      null,
      Buffer.from(canonicalJson(value)),
      local.key,
      Buffer.from(proof.signature, "base64url"),
    )
  )
    throw new Error("Authenticated operator-machine action proof required");
  return value.sequence;
}

export async function prepareHybridAction(
  source: InvocationRequest,
  payload: HybridPayload,
  local: ReturnType<typeof actionConfiguration>,
  packageRoot: string,
  fixture?: { certificate: string },
) {
  const { ConnectorClient, EgressPolicy, parseConnector, PinnedTransport } =
    await import("./adapters.ts");
  const request = parseInvocationRequest(source);
  const cap = payload.capabilities.find(
    (cap) => digest(cap) === request.capability_digest,
  );
  const operation = payload.operations?.find(
    (operation) => operation.capabilityDigest === request.capability_digest,
  );
  if (
    !cap ||
    !operation ||
    cap.execution.kind !== "generic_operation" ||
    cap.id !== request.capability.id ||
    cap.contract_version !== request.capability.version ||
    canonicalJson(cap.policy) !== canonicalJson(request.policy) ||
    request.permission !== operation.permission ||
    !request.confirmed ||
    request.input_digest !== digest(request.inputs) ||
    request.max_attempts !== 1
  )
    throw new Error("Unapproved or unconfirmed hybrid invocation");
  validatePayload(cap.inputs, request.inputs);
  const policy = new EgressPolicy({
    origin: operation.origin,
    addresses: operation.addresses,
    ...(fixture ? { local_fixture: true } : {}),
  });
  if (policy.protocol !== "https:") throw new Error("HTTPS required");
  const secret = privateActionFile(
    local.config.credentials[operation.credentialReference]!,
    packageRoot,
    4096,
  ).trim();
  if (!secret || /[\s\p{Cc}]/u.test(secret))
    throw new Error("Invalid local credential");
  const connector = parseConnector({
    name: operation.operationId,
    base_url: operation.origin,
    auth_type: "bearer",
    auth_secret: operation.credentialReference,
    timeout_seconds: operation.timeoutMilliseconds / 1000,
  });
  const client = new ConnectorClient(new Set([policy.host]), (reference) => {
    if (reference !== operation.credentialReference)
      throw new Error("Unapproved credential");
    return secret;
  });
  const prepared = client.prepareRequest(
    connector,
    {
      method: operation.method,
      path: operation.path,
      body_type: "none",
    },
    {},
    request.invocation_id,
  );
  // Inputs are values, not connector templates or secret-reference expansions.
  prepared.body = new TextEncoder().encode(canonicalJson(request.inputs));
  prepared.headers["content-type"] = "application/json";
  delete prepared.headers["idempotency-key"];
  prepared.headers["x-servinexa-invocation-id"] = request.invocation_id;
  prepared.headers["accept-encoding"] = "identity";
  if (
    prepared.body.length +
      Buffer.byteLength(prepared.url) +
      Buffer.byteLength(canonicalJson(prepared.headers)) >
    operation.requestLimit
  )
    throw new Error("Hybrid request capacity reached");
  return {
    request,
    cap,
    operation,
    prepared,
    policy,
    fixture,
    transport: new PinnedTransport(),
  };
}
export async function executeHybridAction(
  action: Awaited<ReturnType<typeof prepareHybridAction>>,
  resultKey: Uint8Array,
): Promise<InvocationResult> {
  const result = (status: InvocationResult["status"], outputs: unknown = {}) =>
    signResult(
      {
        invocation_id: action.request.invocation_id,
        input_digest: action.request.input_digest,
        capability_digest: action.request.capability_digest,
        status,
        outputs,
      },
      resultKey,
    );
  try {
    const reply = await action.transport.request(
      action.policy,
      action.prepared,
      action.operation.responseLimit,
      AbortSignal.timeout(action.operation.timeoutMilliseconds),
      action.fixture?.certificate,
      [200],
    );
    if (
      reply.status !== 200 ||
      !/^application\/json(?:\s*;|$)/i.test(reply.headers["content-type"] ?? "")
    )
      return result("unknown");
    const outputs = parseJson(Buffer.from(reply.payload).toString("utf8"));
    if (!outputs || typeof outputs !== "object" || Array.isArray(outputs))
      return result("unknown");
    validatePayload(action.cap.outputs, outputs as Record<string, Scalar>);
    return result("succeeded", outputs);
  } catch {
    return result("unknown");
  }
}

export function actionEngineOptions(
  local: ReturnType<typeof actionConfiguration>,
  payload: HybridPayload,
) {
  return { capabilities: payload.capabilities, result_key: local.resultKey };
}

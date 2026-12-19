import {
  canonicalJson,
  cloneJson,
  digest,
  parseCapability,
  parseInvocationRequest,
  parseJson,
  PythonFloat,
  serializeFlatXml,
  xmlName,
  signResult,
  validatePayload,
  validateValue,
  isNumeric,
  type CapabilityVersion,
  type InvocationRequest,
  type InvocationResult,
  type JsonObject,
  type Scalar,
  type FlowValue,
  type ValueSchema,
  type Json,
} from "@servinexa/contracts";
import {
  ConnectorClient,
  ConnectorError,
  parseConnector,
  pointer,
  safeMethods,
  scalarText,
  secretReferences,
  validateParameters,
  type Connector,
} from "../application/connectors.js";
import {
  TrustedExecutionService,
  type ExecutionClaim,
  type HttpExecutor,
} from "../application/execution.js";
import { ExecutionRejected } from "../application/authorization.js";
import {
  assertPrivateTransport,
  ApprovedCustomerNetwork,
  EgressPolicy,
  PinnedTransport,
  type EgressConfiguration,
} from "./http-egress.js";
import {
  parseHttpRequestProof,
  signHttpRequestProof,
  type HttpRequestProof,
} from "./http-request-proof.js";

export interface SecretProvider {
  resolve(
    tenant: string,
    integrationRevision: string,
    reference: string,
    signal?: AbortSignal,
  ): string | Promise<string>;
}
function responseValue(
  data: Json,
  path: string,
  schema: ValueSchema,
): FlowValue {
  if (schema.type !== "array") return pointer(data, path, 4096, true) as Scalar;
  let current = data;
  for (const encoded of path ? path.split("/").slice(1) : []) {
    const part = encoded.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(part))
        throw new ConnectorError("InvalidPointer");
      const index = Number(part);
      if (!Number.isSafeInteger(index) || index >= current.length)
        throw new ConnectorError("MissingMapping");
      current = current[index]!;
    } else if (
      current &&
      typeof current === "object" &&
      !isNumeric(current) &&
      Object.hasOwn(current, part)
    )
      current = (current as JsonObject)[part]!;
    else throw new ConnectorError("MissingMapping");
  }
  validateValue(schema, current);
  return cloneJson(current);
}
export class EnvironmentSecrets implements SecretProvider {
  readonly #references = new Map<string, string>();
  constructor(
    references: readonly {
      tenant: string;
      revision: string;
      reference: string;
      environment: string;
    }[],
    private readonly environment: NodeJS.ProcessEnv = process.env,
  ) {
    for (const entry of references) {
      if (!/^[A-Z][A-Z0-9_]{0,127}$(?![\s\S])/.test(entry.environment))
        throw new ConnectorError("InvalidEnvironmentAlias");
      const key = canonicalJson([
        entry.tenant,
        entry.revision,
        entry.reference,
      ]);
      if (this.#references.has(key))
        throw new ConnectorError("DuplicateSecretScope");
      this.#references.set(key, entry.environment);
    }
  }
  resolve(tenant: string, revision: string, reference: string): string {
    const name = this.#references.get(
      canonicalJson([tenant, revision, reference]),
    );
    const value = name ? this.environment[name] : undefined;
    if (!value) throw new ConnectorError("UnavailableScopedSecret");
    return value;
  }
}
export interface HttpIntegration {
  tenant_id: string;
  capability_id: string;
  version: string;
  integration_revision: string;
  capability_digest: string;
  connector: Connector;
  egress: EgressConfiguration;
  success_contract: string;
  path_parameters?: Record<string, string>;
  query_parameters?: Record<string, string>;
  body_parameters?: Record<string, string>;
  xml_root?: string;
  output_parameters?: Record<string, string>;
  success_statuses?: number[];
  definitive_failure_statuses?: number[];
  failure_contract?: string;
  provider_idempotency?: boolean;
  idempotency_contract?: string;
  request_limit?: number;
  response_limit?: number;
  transport?: {
    method: Extract<CapabilityVersion["execution"], { kind: "http" }>["method"];
    path: string;
    read_only?: true;
  };
  request_proof?: HttpRequestProof;
  failure_response?: Record<string, Record<string, string | string[]>>;
  context_headers?: Record<string, "subject" | "verified_phone" | "confirmation">;
  sensitive_inputs?: string[];
  failure_codes?: Record<
    string,
    "FORBIDDEN" | "PROVIDER_FAILED" | "VALIDATION_FAILED" | "RATE_LIMITED"
  >;
}
type Integration = Omit<Required<HttpIntegration>, "request_proof"> & {
  generic_operation: boolean;
  request_proof?: HttpRequestProof;
};
const pathSlot = /\{([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\}/g;
function integration(
  source: HttpIntegration,
  cap: CapabilityVersion,
  customerNetwork?: ApprovedCustomerNetwork,
): Integration {
  const defaults = {
    path_parameters: {},
    query_parameters: {},
    body_parameters: {},
    xml_root: "",
    output_parameters: {},
    success_statuses: [200, 201, 204],
    definitive_failure_statuses: [],
    failure_contract: "",
    provider_idempotency: false,
    idempotency_contract: "",
    request_limit: 65536,
    response_limit: 65536,
    transport: { method: "GET" as const, path: "/" },
    context_headers: {},
    generic_operation: false,
    sensitive_inputs: [],
    failure_codes: {},
    failure_response: {},
  };
  const value: Integration = {
    ...defaults,
    ...cloneJson(source),
    connector: parseConnector(source.connector),
  };
  const reject = (): never => {
    throw new ConnectorError("InvalidHttpIntegration");
  };
  const execution = transportExecution(source, cap);
  value.generic_operation = cap.execution.kind === "generic_operation";
  value.transport = {
    method: execution.method,
    path: execution.path,
    ...(source.transport?.read_only === true
      ? { read_only: true as const }
      : {}),
  };
  value.context_headers = source.context_headers ?? {};
  if (
    typeof value.xml_root !== "string" ||
    (value.xml_root && !xmlName(value.xml_root))
  )
    reject();
  if (
    value.xml_root &&
    (Object.entries(value.connector.headers).some(
      ([name, text]) =>
        name.toLowerCase() === "content-type" &&
        !/^application\/xml(?:\s*;\s*charset=utf-8)?$/i.test(text.trim()),
    ) ||
      Object.keys(value.connector.header_secrets).some(
        (name) => name.toLowerCase() === "content-type",
      ))
  )
    reject();
  if (
    value.capability_digest !== digest(cap) ||
    (cap.execution.kind === "http" &&
      value.integration_revision !== cap.execution.integration_revision) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(
      value.integration_revision,
    ) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value.tenant_id)
  )
    reject();
  if (
    !value.context_headers ||
    typeof value.context_headers !== "object" ||
    Array.isArray(value.context_headers) ||
    Object.keys(value.context_headers).length > 8 ||
    Object.entries(value.context_headers).some(
      ([name, source]) =>
        !["subject", "verified_phone", "confirmation"].includes(source) ||
        (source === "confirmation" &&
          (cap.policy.effect !== "write" || !cap.policy.confirmation_required)) ||
        !/^[a-z][a-z0-9-]{0,63}$(?![\s\S])/.test(name) ||
        name.startsWith("x-servinexa-") ||
        name.startsWith("x-forwarded-") ||
        [
          "authorization",
          "proxy-authorization",
          "forwarded",
          "te",
          "upgrade",
          "expect",
          "trailer",
          "keep-alive",
          "cookie",
          "host",
          "content-type",
          "content-length",
          "accept",
          "accept-encoding",
          "connection",
          "transfer-encoding",
          "idempotency-key",
          "x-servinexa-invocation-id",
        ].includes(name) ||
        [
          ...Object.keys(value.connector.headers),
          ...Object.keys(value.connector.header_secrets),
          value.connector.auth_header,
        ].some((header) => header.toLowerCase() === name),
    )
  )
    reject();
  if (
    !Array.isArray(value.sensitive_inputs) ||
    value.sensitive_inputs.length > 32 ||
    new Set(value.sensitive_inputs).size !== value.sensitive_inputs.length ||
    value.sensitive_inputs.some(
      (name) =>
        typeof name !== "string" ||
        !Object.hasOwn(cap.inputs.properties, name) ||
        cap.inputs.properties[name]!.type !== "string",
    )
  )
    reject();
  const policy = new EgressPolicy(value.egress, customerNetwork);
  policy.approve(value.connector.base_url);
  value.egress = {
    origin: policy.origin,
    addresses: [...policy.addresses],
    local_fixture: policy.local_fixture,
  };
  if (source.request_proof !== undefined) {
    value.request_proof = parseHttpRequestProof(
      source.request_proof,
      value.egress.origin,
    );
    if (
      !value.generic_operation ||
      [
        ...Object.keys(value.connector.headers),
        ...Object.keys(value.connector.header_secrets),
        ...Object.keys(value.context_headers),
        value.connector.auth_header,
      ].some((name) => name.toLowerCase() === value.request_proof!.header)
    )
      reject();
  }
  value.success_statuses = [...new Set(value.success_statuses)];
  value.definitive_failure_statuses = [
    ...new Set(value.definitive_failure_statuses),
  ];
  if (
    value.connector.auth_location === "query" ||
    Object.values(value.connector.query_params).some((item) =>
      canonicalJson(item).includes("{secret:"),
    )
  )
    reject();
  if (
    [
      ...Object.keys(value.connector.headers),
      ...Object.keys(value.connector.header_secrets),
      value.connector.auth_header,
    ].some((name) =>
      ["x-servinexa-invocation-id", "accept-encoding"].includes(
        name.toLowerCase(),
      ),
    )
  )
    reject();
  if (
    !value.success_contract ||
    [...value.success_contract].length > 2048 ||
    (value.definitive_failure_statuses.length && !value.failure_contract) ||
    (value.provider_idempotency && !value.idempotency_contract)
  )
    reject();
  if (
    !value.success_statuses.length ||
    value.success_statuses.some(
      (code) =>
        !Number.isInteger(code) ||
        ![200, 201, 203, 204, 205, 206].includes(code),
    ) ||
    value.definitive_failure_statuses.some(
      (code) => !Number.isInteger(code) || code < 400 || code > 599,
    )
  )
    reject();
  if (
    value.generic_operation &&
    cap.policy.effect === "write" &&
    value.definitive_failure_statuses.some((status) => status >= 500)
  )
    reject();
  if (
    !value.failure_response ||
    typeof value.failure_response !== "object" ||
    Array.isArray(value.failure_response) ||
    Object.entries(value.failure_response).some(
      ([status, checks]) =>
        !value.definitive_failure_statuses.includes(Number(status)) ||
        !/^[45][0-9]{2}$/.test(status) ||
        !checks ||
        typeof checks !== "object" ||
        Array.isArray(checks) ||
        !Object.keys(checks).length ||
        Object.keys(checks).length > 8 ||
        Object.entries(checks).some(
          ([path, expected]) =>
            !path.startsWith("/") ||
            path.length > 1024 ||
            (typeof expected !== "string" && !Array.isArray(expected)) ||
            (Array.isArray(expected) &&
              (!expected.length || expected.length > 16)) ||
            (Array.isArray(expected) ? expected : [expected]).some(
              (item) => typeof item !== "string" || item.length > 128,
            ),
        ),
    )
  )
    reject();
  if (
    Object.keys(value.failure_response).length &&
    value.definitive_failure_statuses.some(
      (status) => !Object.hasOwn(value.failure_response, String(status)),
    )
  )
    reject();
  if (
    !value.failure_codes ||
    typeof value.failure_codes !== "object" ||
    Array.isArray(value.failure_codes) ||
    Object.entries(value.failure_codes).some(
      ([status, code]) =>
        !/^[45][0-9]{2}$(?![\s\S])/.test(status) ||
        !value.definitive_failure_statuses.includes(Number(status)) ||
        ![
          "FORBIDDEN",
          "PROVIDER_FAILED",
          "VALIDATION_FAILED",
          "RATE_LIMITED",
        ].includes(code),
    )
  )
    reject();
  if (
    [value.request_limit, value.response_limit].some(
      (size) => !Number.isSafeInteger(size) || size < 1 || size > 65536,
    )
  )
    reject();
  for (const fields of [
    value.path_parameters,
    value.query_parameters,
    value.body_parameters,
    value.output_parameters,
  ])
    if (
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      Object.keys(fields).length > 32 ||
      Object.values(fields).some((item) => typeof item !== "string")
    )
      reject();
  validateParameters(
    Object.fromEntries(
      Object.keys(value.query_parameters).map((name) => [name, "mapped"]),
    ),
  );
  if (
    value.xml_root &&
    Object.keys(value.body_parameters).some((name) => !xmlName(name))
  )
    reject();
  if (
    Object.keys(value.body_parameters).some(
      (name) =>
        !name ||
        [...name].length > 128 ||
        [...name].some(
          (char) => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127,
        ),
    )
  )
    reject();
  const slots = new Set(
    [...execution.path.matchAll(pathSlot)].map((match) => match[1]!),
  );
  if (
    slots.size !== Object.keys(value.path_parameters).length ||
    Object.keys(value.path_parameters).some((name) => !slots.has(name))
  )
    reject();
  const inputs = new Set([
    ...Object.values(value.path_parameters),
    ...Object.values(value.query_parameters),
    ...Object.values(value.body_parameters),
  ]);
  if (
    [...inputs].some((name) => !Object.hasOwn(cap.inputs.properties, name)) ||
    cap.inputs.required.some((name) => !inputs.has(name)) ||
    Object.keys(value.output_parameters).some(
      (name) => !Object.hasOwn(cap.outputs.properties, name),
    ) ||
    cap.outputs.required.some(
      (name) => !Object.hasOwn(value.output_parameters, name),
    )
  )
    reject();
  if (
    Object.values(value.output_parameters).some(
      (path) => path.length > 1024 || (path && !path.startsWith("/")),
    )
  )
    reject();
  if (
    safeMethods.has(execution.method)
      ? Object.keys(value.body_parameters).length > 0 || !!value.xml_root
      : !cap.policy.confirmation_required && value.transport.read_only !== true
  )
    reject();
  return value;
}
function transportExecution(
  source: HttpIntegration,
  cap: CapabilityVersion,
): Extract<CapabilityVersion["execution"], { kind: "http" }> {
  if (
    source.transport &&
    Object.keys(source.transport).some(
      (key) => !["method", "path", "read_only"].includes(key),
    )
  )
    throw new ConnectorError("InvalidHttpIntegration");
  const execution =
    cap.execution.kind === "http"
      ? cap.execution
      : cap.execution.kind === "generic_operation" && source.transport
        ? {
            kind: "http" as const,
            method: source.transport.method,
            path: source.transport.path,
            integration_revision: source.integration_revision,
          }
        : undefined;
  if (
    !execution ||
    (cap.execution.kind === "http" &&
      source.transport &&
      canonicalJson(source.transport) !==
        canonicalJson({
          method: execution.method,
          path: execution.path,
        }))
  )
    throw new ConnectorError("InvalidHttpIntegration");
  const readPost =
    cap.execution.kind === "generic_operation" &&
    cap.policy.effect === "read" &&
    execution.method === "POST" &&
    source.transport?.read_only === true;
  if (source.transport?.read_only !== undefined && !readPost)
    throw new ConnectorError("InvalidHttpIntegration");
  const validated = parseCapability({
    ...cap,
    execution: readPost ? { ...execution, method: "GET" } : execution,
  }).execution;
  if (validated.kind !== "http")
    throw new ConnectorError("InvalidHttpIntegration");
  return readPost ? { ...validated, method: "POST" } : validated;
}
export function integrationFingerprint(value: Integration): string {
  return digest({
    tenant: value.tenant_id,
    capability: value.capability_id,
    version: value.version,
    revision: value.integration_revision,
    capability_digest: value.capability_digest,
    connector: {
      ...value.connector,
      timeout_seconds: new PythonFloat(value.connector.timeout_seconds),
    },
    egress: {
      origin: value.egress.origin,
      addresses: [...value.egress.addresses].sort(),
      local_fixture: value.egress.local_fixture === true,
    },
    success_contract: value.success_contract,
    path: value.path_parameters,
    query: value.query_parameters,
    body: value.body_parameters,
    ...(value.xml_root ? { xml_root: value.xml_root } : {}),
    outputs: value.output_parameters,
    success: [...value.success_statuses].sort((a, b) => a - b),
    failure: [...value.definitive_failure_statuses].sort((a, b) => a - b),
    failure_contract: value.failure_contract,
    idempotency: value.provider_idempotency,
    idempotency_contract: value.idempotency_contract,
    request_limit: value.request_limit,
    response_limit: value.response_limit,
    ...(value.generic_operation ? { transport: value.transport } : {}),
    ...(Object.keys(value.context_headers).length
      ? { context_headers: value.context_headers }
      : {}),
    ...(value.sensitive_inputs.length
      ? { sensitive_inputs: value.sensitive_inputs }
      : {}),
    ...(Object.keys(value.failure_codes).length
      ? { failure_codes: value.failure_codes }
      : {}),
    ...(value.request_proof ? { request_proof: value.request_proof } : {}),
    ...(Object.keys(value.failure_response).length
      ? { failure_response: value.failure_response }
      : {}),
  });
}
export function httpIntegrationFingerprint(
  source: HttpIntegration,
  capability: CapabilityVersion,
): string {
  return integrationFingerprint(
    integration(source, parseCapability(capability)),
  );
}
async function boundedSecret(
  provider: SecretProvider,
  tenant: string,
  revision: string,
  reference: string,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw new ConnectorError("BoundedOrCancelled");
  return new Promise((resolve, reject) => {
    const abort = () => reject(new ConnectorError("BoundedOrCancelled"));
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve()
      .then(() => provider.resolve(tenant, revision, reference, signal))
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
export interface HttpExecutorOptions {
  clock?: () => number;
  capabilities: readonly CapabilityVersion[];
  integrations: readonly HttpIntegration[];
  secrets: SecretProvider;
  resultKey: Uint8Array;
  enableNonproduction?: boolean;
  cancellation?: AbortSignal;
  fixtureCertificate?: string;
  customerNetwork?: ApprovedCustomerNetwork;
  verifiedContext?: (
    request: InvocationRequest,
    tenant: string,
    conversation: string,
  ) => Promise<{ subject: string; verified_phone?: string; expires_at?: number }>;
  beforeDispatch?: (
    request: InvocationRequest,
    context: Readonly<{ subject: string }> | undefined,
    conversation: string,
  ) => Promise<void>;
}
export class HttpCapabilityExecutor implements HttpExecutor {
  readonly kind = "secure_http" as const;
  readonly enabled: boolean;
  readonly #catalog = new Map<string, CapabilityVersion>();
  readonly #integrations = new Map<
    string,
    { value: Integration; fingerprint: string; policy: EgressPolicy }
  >();
  readonly #key: Uint8Array;
  readonly #secrets: SecretProvider;
  readonly #cancellation: AbortSignal | undefined;
  readonly #certificate: string | undefined;
  readonly #verifiedContext: HttpExecutorOptions["verifiedContext"];
  readonly #beforeDispatch: HttpExecutorOptions["beforeDispatch"];
  readonly #clock: () => number;
  constructor(options: HttpExecutorOptions) {
    assertPrivateTransport();
    if (
      !(options.resultKey instanceof Uint8Array) ||
      options.resultKey.length < 32 ||
      options.capabilities.length > 64 ||
      options.integrations.length > 64
    )
      throw new ConnectorError("InvalidHttpRegistry");
    this.enabled = options.enableNonproduction === true;
    this.#key = options.resultKey.slice();
    this.#secrets = options.secrets;
    this.#cancellation = options.cancellation;
    this.#certificate = options.fixtureCertificate;
    this.#verifiedContext = options.verifiedContext;
    this.#beforeDispatch = options.beforeDispatch;
    this.#clock = options.clock ?? (() => Date.now() / 1000);
    for (const source of options.capabilities) {
      const cap = parseCapability(source),
        key = canonicalJson([cap.id, cap.contract_version]);
      if (this.#catalog.has(key))
        throw new ConnectorError("DuplicateHttpCapability");
      this.#catalog.set(key, cap);
    }
    for (const source of options.integrations) {
      const cap = this.#catalog.get(
        canonicalJson([source.capability_id, source.version]),
      );
      if (!cap) throw new ConnectorError("HttpCapabilityRequired");
      const value = integration(source, cap, options.customerNetwork),
        policy = new EgressPolicy(value.egress, options.customerNetwork);
      if (
        (Object.keys(value.context_headers).length || value.request_proof) &&
        !this.#verifiedContext
      )
        throw new ConnectorError("VerifiedContextRequired");
      if (
        this.#certificate &&
        (!policy.local_fixture || Buffer.byteLength(this.#certificate) > 65536)
      )
        throw new ConnectorError("FixtureCertificateOnly");
      const key = canonicalJson([
        value.tenant_id,
        cap.id,
        cap.contract_version,
      ]);
      if (this.#integrations.has(key))
        throw new ConnectorError("DuplicateScopedIntegration");
      this.#integrations.set(key, {
        value,
        fingerprint: integrationFingerprint(value),
        policy,
      });
    }
    Object.freeze(this);
  }
  forClaim(
    service: TrustedExecutionService,
    token: unknown,
    claim: ExecutionClaim,
  ) {
    if (!(service instanceof TrustedExecutionService))
      throw new ConnectorError("TrustedExecutionServiceRequired");
    const pinned = cloneJson(claim);
    return {
      execute: (request: InvocationRequest) =>
        this.#execute(service, token, pinned, request),
    };
  }
  #result(
    request: InvocationRequest,
    status: InvocationResult["status"],
    error_code?: string,
    outputs?: JsonObject,
  ): InvocationResult {
    return signResult(
      {
        invocation_id: request.invocation_id,
        input_digest: request.input_digest,
        capability_digest: request.capability_digest,
        status,
        ...(error_code ? { error_code } : {}),
        ...(outputs ? { outputs } : {}),
      },
      this.#key,
    );
  }
  async #execute(
    service: TrustedExecutionService,
    token: unknown,
    claim: ExecutionClaim,
    source: InvocationRequest,
  ): Promise<InvocationResult> {
    assertPrivateTransport();
    if (!this.enabled)
      throw new ConnectorError("TrustedNonproductionClaimRequired");
    const request = parseInvocationRequest(source);
    if (canonicalJson(request) !== canonicalJson(claim.request))
      throw new ConnectorError("ClaimRequestChanged");
    // Tenant identity comes from a validated claim, never an executor-supplied tenant.
    const claimView = await service.getExecutorTenant(token, claim);
    const cap = this.#catalog.get(
      canonicalJson([request.capability.id, request.capability.version]),
    );
    const registered = this.#integrations.get(
      canonicalJson([
        claimView,
        request.capability.id,
        request.capability.version,
      ]),
    );
    if (!cap || !registered)
      return this.#result(request, "failed", "NOT_SUPPORTED");
    const { value, fingerprint, policy } = registered;
    let dispatched = false;
    const timer = new AbortController();
    const timeout = setTimeout(
      () => timer.abort(),
      value.connector.timeout_seconds * 1000,
    );
    const signal = this.#cancellation
      ? AbortSignal.any([timer.signal, this.#cancellation])
      : timer.signal;
    try {
      if (
        fingerprint !== integrationFingerprint(value) ||
        digest(cap) !== request.capability_digest ||
        canonicalJson(cap.policy) !== canonicalJson(request.policy) ||
        !["http", "generic_operation"].includes(cap.execution.kind)
      )
        throw new ConnectorError("PinnedIntegrationChanged");
      const execution = transportExecution(value, cap);
      validatePayload(cap.inputs, request.inputs);
      await service.authorizeDispatch(
        token,
        claim.conversation_id,
        claim.invocation_id,
        claim.token,
        request,
        fingerprint,
        false,
      );
      if (signal.aborted)
        return this.#result(request, "failed", "DEADLINE_EXCEEDED");
      const context = await this.#verifiedContext?.(
        request,
        claimView,
        claim.conversation_id,
      );
      if (
        context &&
        (typeof context.subject !== "string" ||
          !/^[A-Za-z0-9_-]{1,128}$(?![\s\S])/.test(context.subject) ||
          (context.verified_phone !== undefined &&
            (typeof context.verified_phone !== "string" ||
              !/^\+[1-9][0-9]{1,14}$(?![\s\S])/.test(context.verified_phone))) ||
          (context.expires_at !== undefined &&
            (!Number.isFinite(context.expires_at) ||
              context.expires_at <= this.#clock())))
      )
        throw new ConnectorError("InvalidVerifiedContext");
      if (
        Object.values(value.context_headers).includes("verified_phone") &&
        !context?.verified_phone
      )
        throw new ConnectorError("VerifiedPhoneRequired");
      const resolved = new Map<string, string>();
      const references = new Set(Object.values(value.connector.header_secrets));
      for (const text of Object.values(value.connector.headers))
        for (const match of text.matchAll(/\{secret:(CONNECTOR_[A-Z0-9_]+)\}/g))
          references.add(match[1]!);
      if (value.connector.auth_type !== "none" && value.connector.auth_secret)
        references.add(value.connector.auth_secret);
      if (
        value.connector.auth_type === "basic" &&
        value.connector.auth_username_secret
      )
        references.add(value.connector.auth_username_secret);
      const approved = secretReferences(value.connector);
      for (const reference of references) {
        if (!approved.has(reference))
          throw new ConnectorError("UnapprovedSecretReference");
        const secret = await boundedSecret(
          this.#secrets,
          value.tenant_id,
          value.integration_revision,
          reference,
          signal,
        );
        if (
          typeof secret !== "string" ||
          !secret ||
          !secret.isWellFormed() ||
          [...secret].length > 4096
        )
          throw new ConnectorError("InvalidScopedSecret");
        resolved.set(reference, secret);
      }
      if (value.request_proof) {
        const reference = value.request_proof.private_key_reference;
        if (references.has(reference))
          throw new ConnectorError("IndependentRequestSigningKeyRequired");
        const key = await boundedSecret(
          this.#secrets,
          value.tenant_id,
          value.integration_revision,
          reference,
          signal,
        );
        if ([...resolved.values()].includes(key))
          throw new ConnectorError("IndependentRequestSigningKeyRequired");
        resolved.set(reference, key);
      }
      const client = new ConnectorClient(
        new Set([new URL(value.connector.base_url).hostname]),
        (reference) => {
          const secret = resolved.get(reference);
          if (!secret) throw new ConnectorError("UnapprovedSecretReference");
          return secret;
        },
      );
      const names = Object.keys(request.inputs).sort(),
        aliases = new Map(names.map((name, index) => [name, "arg_" + index]));
      const variables = Object.fromEntries(
        names.map((name) => [aliases.get(name)!, request.inputs[name]!]),
      );
      for (const name of Object.values(value.path_parameters)) {
        const text = scalarText(request.inputs[name]!);
        if (
          [".", ".."].includes(text) ||
          !/^[A-Za-z0-9_.~-]+$(?![\s\S])/.test(text)
        )
          throw new ConnectorError("InvalidPathParameter");
      }
      const fields = (mapping: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(mapping)
            .filter(([, name]) => aliases.has(name))
            .map(([name, sourceName]) => [
              name,
              "{" + aliases.get(sourceName)! + "}",
            ]),
        );
      const prepared = client.prepareRequest(
        value.connector,
        {
          method: execution.method,
          path: execution.path.replace(
            pathSlot,
            (_match, slot: string) =>
              "{" + aliases.get(value.path_parameters[slot]!)! + "}",
          ),
          query_params: fields(value.query_parameters),
          body: fields(value.body_parameters),
          body_type:
            !value.xml_root && Object.keys(value.body_parameters).length
              ? "json"
              : "none",
        },
        variables,
        request.invocation_id,
      );
      if (value.xml_root) {
        prepared.body = new TextEncoder().encode(
          serializeFlatXml(
            value.xml_root,
            Object.fromEntries(
              Object.entries(value.body_parameters)
                .filter(([, name]) => Object.hasOwn(request.inputs, name))
                .map(([name, source]) => [
                  name,
                  typeof request.inputs[source] === "string"
                    ? request.inputs[source]
                    : canonicalJson(request.inputs[source]),
                ]),
            ),
          ),
        );
        prepared.headers["content-type"] ??= "application/xml";
      }
      if (!value.provider_idempotency)
        delete prepared.headers["idempotency-key"];
      for (const [header, source] of Object.entries(value.context_headers)) {
        if (!context) throw new ConnectorError("VerifiedContextRequired");
        prepared.headers[header] =
          source === "confirmation" ? "confirmed" : context[source]!;
      }
      let proofExpiresAt: number | undefined;
      if (value.request_proof) {
        if (!context) throw new ConnectorError("VerifiedContextRequired");
        const proof = signHttpRequestProof(value.request_proof, {
          privateKey: resolved.get(value.request_proof.private_key_reference)!,
          subject: context.subject,
          method: execution.method,
          target: new URL(prepared.url).pathname + new URL(prepared.url).search,
          body: prepared.body,
          now: this.#clock(),
          expiresAt: context.expires_at,
          confirmed:
            cap.policy.effect === "write" && cap.policy.confirmation_required,
        });
        prepared.headers[value.request_proof.header] = proof.token;
        proofExpiresAt = proof.expiresAt;
      }
      prepared.headers["x-servinexa-invocation-id"] = request.invocation_id;
      prepared.headers["accept-encoding"] = "identity";
      const url = new URL(prepared.url);
      const wireHeaders = {
        ...prepared.headers,
        host: url.host,
        connection: "close",
        ...(prepared.body.length
          ? { "content-length": String(prepared.body.length) }
          : {}),
      };
      policy.approve(prepared.url);
      const headerBytes = Object.entries(wireHeaders).reduce(
        (sum, [key, item]) =>
          sum + Buffer.byteLength(key) + Buffer.byteLength(item),
        0,
      );
      if (
        headerBytes > 8192 ||
        Buffer.byteLength(prepared.url) + prepared.body.length + headerBytes >
          value.request_limit
      )
        throw new ConnectorError("RequestTooLarge");
      if (signal.aborted)
        return this.#result(request, "failed", "DEADLINE_EXCEEDED");
      await this.#beforeDispatch?.(request, context, claim.conversation_id);
      const current = await this.#verifiedContext?.(
        request,
        claimView,
        claim.conversation_id,
      );
      if (canonicalJson(current ?? null) !== canonicalJson(context ?? null))
        throw new ExecutionRejected("ACCESS_DENIED");
      if (current?.expires_at !== undefined && current.expires_at <= this.#clock())
        throw new ExecutionRejected("ACCESS_DENIED");
      if (proofExpiresAt !== undefined && proofExpiresAt <= this.#clock())
        throw new ExecutionRejected("ACCESS_DENIED");
      if (signal.aborted)
        return this.#result(request, "failed", "DEADLINE_EXCEEDED");
      assertPrivateTransport();
      await service.authorizeDispatch(
        token,
        claim.conversation_id,
        claim.invocation_id,
        claim.token,
        request,
        fingerprint,
      );
      dispatched = true;
      const reply = await new PinnedTransport().request(
        policy,
        prepared,
        value.response_limit,
        signal,
        this.#certificate,
        [
          ...value.success_statuses,
          ...Object.keys(value.failure_response).map(Number),
        ],
      );
      if (reply.status === 202) return this.#result(request, "pending");
      if (value.definitive_failure_statuses.includes(reply.status)) {
        const checks = value.failure_response[String(reply.status)];
        if (checks) {
          const type = (reply.headers["content-type"] ?? "")
            .split(";")[0]!
            .toLowerCase();
          if (type !== "application/json" && !type.endsWith("+json"))
            throw new ConnectorError("DefinitiveFailureEnvelopeRequired");
          const data = parseJson(
            new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
          );
          for (const [path, expected] of Object.entries(checks)) {
            const actual = pointer(data, path, 128, true);
            if (
              !(Array.isArray(expected) ? expected : [expected]).includes(
                actual as string,
              )
            )
              throw new ConnectorError("DefinitiveFailureEnvelopeRequired");
          }
        }
        return this.#result(
          request,
          "failed",
          value.failure_codes[String(reply.status)] ?? "PROVIDER_FAILED",
        );
      }
      if (!value.success_statuses.includes(reply.status))
        return this.#result(
          request,
          cap.policy.effect === "read" &&
            (safeMethods.has(execution.method) ||
              value.transport.read_only === true)
            ? "failed"
            : "unknown",
          "PROVIDER_UNAVAILABLE",
        );
      const protectedInputs = new Set(
        value.sensitive_inputs
          .map((name) => request.inputs[name])
          .filter(
            (value): value is string =>
              typeof value === "string" && value.length > 0,
          ),
      );
      if (context?.verified_phone) protectedInputs.add(context.verified_phone);
      const sensitive = [
        ...resolved.values(),
        ...protectedInputs,
        ...Object.entries(prepared.headers)
          .filter(([key]) =>
            [
              "authorization",
              ...Object.entries(value.context_headers)
                .filter(([, source]) => source !== "confirmation")
                .map(([name]) => name),
              ...(value.request_proof ? [value.request_proof.header] : []),
              ...Object.keys(value.connector.header_secrets).map((name) =>
                name.toLowerCase(),
              ),
            ].includes(key),
          )
          .map(([, item]) => item),
      ];
      if (prepared.headers.authorization)
        sensitive.push(prepared.headers.authorization.split(" ", 2)[1]!);
      if (
        sensitive.some(
          (secret) =>
            (secret.length >= 8 || protectedInputs.has(secret)) &&
            Buffer.from(reply.payload).includes(Buffer.from(secret)),
        )
      )
        throw new ConnectorError("CredentialEchoForbidden");
      const type = (reply.headers["content-type"] ?? "")
        .split(";")[0]!
        .toLowerCase();
      if (
        Object.keys(value.output_parameters).length &&
        type !== "application/json" &&
        !type.endsWith("+json")
      )
        throw new ConnectorError("JSONResponseRequired");
      const data =
        reply.payload.length && Object.keys(value.output_parameters).length
          ? parseJson(
              new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
            )
          : {};
      const outputs: JsonObject = {};
      for (const [name, path] of Object.entries(value.output_parameters)) {
        try {
          outputs[name] = responseValue(
            data,
            path,
            cap.outputs.properties[name]!,
          );
        } catch (error) {
          if (
            !(error instanceof ConnectorError) ||
            error.message !== "MissingMapping" ||
            cap.outputs.required.includes(name)
          )
            throw error;
        }
      }
      validatePayload(cap.outputs, outputs as Record<string, FlowValue>);
      const pending: unknown[] = [outputs];
      while (pending.length) {
        const item = pending.pop();
        const text =
          typeof item === "string"
            ? item
            : typeof item === "boolean" || isNumeric(item)
              ? canonicalJson(item)
              : undefined;
        if (
          text !== undefined &&
          sensitive.some(
            (secret) =>
              text === secret ||
              ((secret.length >= 8 || protectedInputs.has(secret)) &&
                text.includes(secret)),
          )
        )
          throw new ConnectorError("CredentialEchoForbidden");
        if (Array.isArray(item)) pending.push(...item);
        else if (item && typeof item === "object" && !isNumeric(item))
          pending.push(...Object.values(item));
      }
      return this.#result(
        request,
        "succeeded",
        undefined,
        outputs as Record<string, FlowValue>,
      );
    } catch (error) {
      if (error instanceof ExecutionRejected) throw error;
      const unknown =
        dispatched &&
        (cap.policy.effect === "write" ||
          (!safeMethods.has(value.transport.method) &&
            value.transport.read_only !== true));
      return this.#result(
        request,
        unknown ? "unknown" : "failed",
        unknown
          ? "OUTCOME_UNKNOWN"
          : signal.aborted
            ? "DEADLINE_EXCEEDED"
            : "VALIDATION_FAILED",
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

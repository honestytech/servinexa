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
  type CapabilityVersion,
  type InvocationRequest,
  type InvocationResult,
  type JsonObject,
  type Scalar,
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

export interface SecretProvider {
  resolve(
    tenant: string,
    integrationRevision: string,
    reference: string,
    signal?: AbortSignal,
  ): string | Promise<string>;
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
    const value = name ? process.env[name] : undefined;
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
}
type Integration = Required<HttpIntegration>;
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
  };
  const value: Integration = {
    ...defaults,
    ...cloneJson(source),
    connector: parseConnector(source.connector),
  };
  const reject = (): never => {
    throw new ConnectorError("InvalidHttpIntegration");
  };
  if (cap.execution.kind !== "http") return reject();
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
    value.integration_revision !== cap.execution.integration_revision ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value.tenant_id)
  )
    reject();
  const policy = new EgressPolicy(value.egress, customerNetwork);
  policy.approve(value.connector.base_url);
  value.egress = {
    origin: policy.origin,
    addresses: [...policy.addresses],
    local_fixture: policy.local_fixture,
  };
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
    [...cap.execution.path.matchAll(pathSlot)].map((match) => match[1]!),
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
    safeMethods.has(cap.execution.method)
      ? Object.keys(value.body_parameters).length > 0 || !!value.xml_root
      : !cap.policy.confirmation_required
  )
    reject();
  return value;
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
  });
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
  capabilities: readonly CapabilityVersion[];
  integrations: readonly HttpIntegration[];
  secrets: SecretProvider;
  resultKey: Uint8Array;
  enableNonproduction?: boolean;
  cancellation?: AbortSignal;
  fixtureCertificate?: string;
  customerNetwork?: ApprovedCustomerNetwork;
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
        cap.execution.kind !== "http"
      )
        throw new ConnectorError("PinnedIntegrationChanged");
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
          method: cap.execution.method,
          path: cap.execution.path.replace(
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
        value.success_statuses,
      );
      if (reply.status === 202) return this.#result(request, "pending");
      if (value.definitive_failure_statuses.includes(reply.status))
        return this.#result(request, "failed", "PROVIDER_FAILED");
      if (!value.success_statuses.includes(reply.status))
        return this.#result(
          request,
          cap.policy.effect === "read" && safeMethods.has(cap.execution.method)
            ? "failed"
            : "unknown",
          "PROVIDER_UNAVAILABLE",
        );
      const sensitive = [
        ...resolved.values(),
        ...Object.entries(prepared.headers)
          .filter(([key]) =>
            [
              "authorization",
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
            secret.length >= 8 &&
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
          outputs[name] = pointer(data, path, 4096, true);
        } catch (error) {
          if (
            !(error instanceof ConnectorError) ||
            error.message !== "MissingMapping" ||
            cap.outputs.required.includes(name)
          )
            throw error;
        }
      }
      validatePayload(cap.outputs, outputs as Record<string, Scalar>);
      if (
        Object.values(outputs).some(
          (item) =>
            typeof item === "string" &&
            sensitive.some(
              (secret) =>
                item === secret ||
                (secret.length >= 8 && item.includes(secret)),
            ),
        )
      )
        throw new ConnectorError("CredentialEchoForbidden");
      return this.#result(
        request,
        "succeeded",
        undefined,
        outputs as Record<string, Scalar>,
      );
    } catch (error) {
      if (error instanceof ExecutionRejected) throw error;
      const unknown =
        dispatched &&
        (cap.policy.effect === "write" ||
          (cap.execution.kind === "http" &&
            !safeMethods.has(cap.execution.method)));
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

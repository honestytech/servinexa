import {
  digest,
  cloneJson,
  parseCapability,
  type CapabilityVersion,
  type InvocationRequest,
} from "@servinexa/contracts";
import { ControlPlane, ControlRejected } from "../application/control-plane.js";
import { ExecutionRejected } from "../application/authorization.js";
import { parseConnector } from "../application/connectors.js";
import type { InvocationJournal } from "../application/journal.js";
import {
  HttpCapabilityExecutor,
  httpIntegrationFingerprint,
  type HttpIntegration,
  type SecretProvider,
} from "../infrastructure/http-capabilities.js";
import {
  OperationRuns,
  type OperationRunRegistry,
} from "../infrastructure/operation-runs.js";
import type {
  OperationScope,
  VerifiedOperationAdmission,
} from "../infrastructure/operation-dispatcher.js";

export interface HttpOperationConnection {
  tenant_id: string;
  application_id: string;
  revision: string;
  permission: string;
  approved_at: number;
  expires_at: number;
  read_only?: boolean;
  capabilities: readonly CapabilityVersion[];
  bindings: readonly HttpIntegration[];
  tenant_revisions?: Record<string, string>;
}

export function createHttpOperationRuns(options: {
  control: ControlPlane;
  journal: InvocationJournal;
  key: Uint8Array;
  clock: () => number;
  connections: readonly HttpOperationConnection[];
  unavailableScopes?: ReadonlyMap<string, "MANAGED_CONNECTION_APPROVAL_STALE">;
  secrets: SecretProvider;
  admission(
    proof: unknown,
    scope: OperationScope,
  ): Promise<VerifiedOperationAdmission>;
  isCredential(value: string, scope: Pick<HttpOperationConnection, "tenant_id" | "application_id">): boolean;
  checkAvailability?(connection: Readonly<HttpOperationConnection>): void;
  beforeDispatch?(
    request: InvocationRequest,
    admission: VerifiedOperationAdmission,
    scope: OperationScope,
  ): Promise<void>;
  allowDevelopmentAdmission?: boolean;
  fixtureCertificate?: string;
}) {
  if ((!options.connections.length && !options.unavailableScopes?.size) || options.connections.length > 32)
    throw new ControlRejected(422, "INVALID_OPERATION_CONFIGURATION");
  const registry = new Map<
    string,
    { connection: HttpOperationConnection; value: OperationRunRegistry }
  >();
  for (const source of options.connections) {
    const connection = cloneJson(source);
    const id = JSON.stringify([
      connection.tenant_id,
      connection.application_id,
    ]);
    if (
      registry.has(id) ||
      typeof connection.tenant_id !== "string" ||
      typeof connection.application_id !== "string" ||
      typeof connection.revision !== "string" ||
      typeof connection.permission !== "string" ||
      (connection.read_only !== undefined &&
        typeof connection.read_only !== "boolean") ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(
        connection.tenant_id,
      ) ||
      !/^[a-f0-9]{32}$(?![\s\S])/.test(connection.application_id) ||
      !connection.revision.startsWith(connection.application_id + ".") ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(
        connection.permission,
      ) ||
      !Number.isSafeInteger(connection.approved_at) ||
      !Number.isSafeInteger(connection.expires_at) ||
      connection.approved_at < 0 ||
      connection.expires_at <= connection.approved_at ||
      connection.expires_at - connection.approved_at > 30 * 86400 ||
      !connection.capabilities.length ||
      connection.capabilities.length > 64 ||
      connection.bindings.length !== connection.capabilities.length
    )
      throw new ControlRejected(422, "INVALID_OPERATION_CONFIGURATION");
    const capabilities = connection.capabilities.map(parseCapability);
    if (
      capabilities.some(
        (capability) => capability.execution.kind !== "generic_operation",
      )
    )
      throw new ControlRejected(422, "GENERIC_OPERATION_CONTRACT_REQUIRED");
    for (const binding of connection.bindings) {
      if (binding.egress.local_fixture && process.env.NODE_ENV !== "test")
        throw new ControlRejected(422, "FIXTURE_OPERATION_BINDING_FORBIDDEN");
      if (
        binding.tenant_id !== connection.tenant_id ||
        binding.integration_revision !== connection.revision ||
        binding.connector.timeout_seconds > 5 ||
        !capabilities.some(
          (capability) =>
            capability.id === binding.capability_id &&
            capability.contract_version === binding.version &&
            digest(capability) === binding.capability_digest,
        )
      )
        throw new ControlRejected(422, "OPERATION_BINDING_SCOPE_REQUIRED");
    }
    const common = {
      capabilities,
      integrations: connection.bindings,
      secrets: options.secrets,
      resultKey: options.key,
      enableNonproduction: true,
      clock: options.clock,
      ...(options.fixtureCertificate
        ? { fixtureCertificate: options.fixtureCertificate }
        : {}),
    };
    new HttpCapabilityExecutor({
      ...common,
      verifiedContext: async () => {
        throw new ExecutionRejected("AUTH_REQUIRED");
      },
    });
    const value: OperationRunRegistry = {
      configurationDigest: digest({
        private_input_version: "nonretained1",
        permission: connection.permission,
        revision: connection.revision,
        capabilities: capabilities
          .map((capability) => digest(capability))
          .sort(),
        bindings: connection.bindings
          .map((binding) =>
            httpIntegrationFingerprint(
              binding,
              capabilities.find(
                (capability) =>
                  capability.id === binding.capability_id &&
                  capability.contract_version === binding.version,
              )!,
            ),
          )
          .sort(),
      }),
      readOnly: connection.read_only !== false,
      allowDevelopmentAdmission: options.allowDevelopmentAdmission === true,
      operations: capabilities.map((capability) => ({
        capability,
        permission: connection.permission,
        revision: connection.revision,
      })),
      admission: options.admission,
      isCredential: (value) => options.isCredential(value, connection),
      sensitiveInputs: connection.bindings.map((binding) => ({
        capability_digest: binding.capability_digest,
        fields: binding.sensitive_inputs ?? [],
      })),
      executor(scope, admission) {
        const verify = async (
          request: InvocationRequest,
          tenant: string,
          conversation: string,
        ) => {
          const now = options.clock();
          if (
            !Number.isFinite(now) ||
            now < connection.approved_at ||
            now >= connection.expires_at ||
            tenant !== scope.tenant_id ||
            tenant !== connection.tenant_id ||
            conversation !== scope.conversation_id ||
            scope.application_id !== connection.application_id ||
            request.permission !== connection.permission ||
            request.max_attempts !== 1
          )
            throw new ExecutionRejected("ACCESS_DENIED");
          const current = await admission();
          if (
            current.permission !== connection.permission ||
            current.expires_at <= options.clock()
          )
            throw new ExecutionRejected("ACCESS_DENIED");
          return current;
        };
        return new HttpCapabilityExecutor({
          ...common,
          verifiedContext: async (request, tenant, conversation) => ({
            ...(await verify(request, tenant, conversation)),
          }),
          beforeDispatch: async (request, _context, conversation) => {
            const current = await verify(
              request,
              scope.tenant_id,
              conversation,
            );
            await options.beforeDispatch?.(request, current, scope);
          },
        });
      },
    };
    registry.set(id, { connection, value });
  }
  return new OperationRuns({
    ...options,
    isConnectionCredential(value, tenant, app) {
      const unavailable = options.unavailableScopes?.get(JSON.stringify([tenant, app]));
      if (unavailable) throw new ControlRejected(503, unavailable);
      const connection = registry.get(JSON.stringify([tenant, app]))?.connection;
      return connection ? options.isCredential(value, connection) : false;
    },
    connectionConfiguration(tenant, app, id, version) {
      const unavailable = options.unavailableScopes?.get(JSON.stringify([tenant, app]));
      if (unavailable) throw new ControlRejected(503, unavailable);
      const source = registry.get(JSON.stringify([tenant, app]))?.connection;
      const capability = source?.capabilities.find(
        (item) => item.id === id && item.contract_version === version,
      );
      const binding = source?.bindings.find(
        (item) => item.capability_id === id && item.version === version,
      );
      if (!source || !capability || !binding?.transport) return undefined;
      const connector = parseConnector(binding.connector);
      return {
        capability: cloneJson(capability),
        revision: source.revision,
        isCredential: (value: string) => options.isCredential(value, {tenant_id: tenant, application_id: app}),
        resolveCredential: (reference: string) => options.secrets.resolve(tenant, source.revision, reference),
        read_only_post: binding.transport.read_only === true,
        xml_root: binding.xml_root ?? "",
        header_policy: {
          connectorHeaderNames: [...Object.keys(connector.headers), ...Object.keys(connector.header_secrets)],
          contextHeaderNames: Object.keys(binding.context_headers ?? {}),
          ...(binding.request_proof ? {requestProofHeader: binding.request_proof.header} : {}),
        },
        ...(source.tenant_revisions?.[digest(capability)] ? {
          tenant_revision_id: source.tenant_revisions[digest(capability)]!,
        } : {}),
        configuration: {
          name: connector.name,
          base_url: connector.base_url,
          method: binding.transport.method,
          path: binding.transport.path,
          auth_type: connector.auth_type,
          auth_header: connector.auth_header,
          auth_location: connector.auth_location,
          timeout_seconds: connector.timeout_seconds,
          path_parameters: { ...binding.path_parameters },
          query_parameters: { ...binding.query_parameters },
          body_parameters: { ...binding.body_parameters },
          output_parameters: { ...binding.output_parameters },
        },
        credentials: {
          ...(connector.auth_secret ? { secret: {
            reference: connector.auth_secret, revision: source.revision,
          } } : {}),
          ...(connector.auth_username_secret ? { username: {
            reference: connector.auth_username_secret, revision: source.revision,
          } } : {}),
        },
      };
    },
    registry(tenant, app) {
      const unavailable = options.unavailableScopes?.get(JSON.stringify([tenant, app]));
      if (unavailable) throw new ControlRejected(503, unavailable);
      const found = registry.get(JSON.stringify([tenant, app]));
      if (!found) return undefined;
      options.checkAvailability?.(found.connection);
      const now = options.clock();
      if (
        !Number.isFinite(now) ||
        now < found.connection.approved_at ||
        now >= found.connection.expires_at
      )
        throw new ControlRejected(403, "OPERATION_APPROVAL_EXPIRED");
      return found.value;
    },
  });
}

import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { Script } from "node:vm";
import ts from "typescript";
import {
  digest,
  validatePayload,
  type CapabilityVersion,
} from "@servinexa/contracts";
import type { createApp } from "../../apps/api/dist/app.js";
import type { HttpIntegration } from "../../apps/api/src/infrastructure/http-capabilities.js";

const require = createRequire(import.meta.url);
type Client = {
  id: string;
  landlord_id: string;
  tenant_issuer?: string;
  permissions: string[];
};
type Admission = {
  verify(request: unknown, client: Client, enrollment: boolean): string;
};

function providerLoader(root: string, globals: Record<string, unknown> = {}) {
  const allowed = new Set(
    [
      "src/contracts.ts",
      "src/tenant-admission.ts",
      "src/tenant-operation-outputs.ts",
      "integrations/servinexa/tenant-api.ts",
    ].map((file) => resolve(root, file)),
  );
  const cache = new Map<string, Record<string, unknown>>();
  function load(file: string): Record<string, unknown> {
    if (!allowed.has(file)) throw new Error("Unapproved fixture source");
    const existing = cache.get(file);
    if (existing) return existing;
    const exports: Record<string, unknown> = {};
    cache.set(file, exports);
    const source = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ESNext,
      },
    }).outputText;
    new Script(source, { filename: file }).runInNewContext(
      {
        exports,
        URL,
        AbortSignal,
        Buffer,
        Date,
        ...globals,
        require(name: string) {
          if (["node:crypto", "node:fs"].includes(name)) return require(name);
          return load(resolve(file, "..", name));
        },
      },
      { timeout: 1000 },
    );
    return exports;
  }
  return load;
}

export function registerContractNativeRentProvider(options: {
  checkout: string;
  app: ReturnType<typeof createApp>;
  origin(): string;
  token: string;
  client: Client;
  publicKey: string;
  keyId: string;
  capabilities: readonly CapabilityVersion[];
}) {
  if (process.env.NODE_ENV !== "test")
    throw new Error("Owned contract-provider fixture required");
  const root = process.env.SERVINEXA_RENT_HANDOFF_REFERENCE ?? options.checkout;
  if (!isAbsolute(root))
    throw new Error("Absolute read-only handoff reference required");
  const provider = providerLoader(root)(join(root, "src/tenant-admission.ts"));
  const createAdmission = provider.tenantAdmission as (
    config: object,
    clients: Client[],
  ) => Admission;
  let admission: Admission | undefined;
  for (const capability of options.capabilities) {
    options.app.route({
      method: "POST",
      url:
        "/api/v1/tenant/operations/" +
        capability.id.replace("rent.tenant.", ""),
      async handler(request, reply) {
        const write = capability.policy.effect === "write";
        const reject = (
          status: number,
          code: string,
          outcome = "not_applied",
        ) =>
          reply.code(status).send({
            error: { code, ...(write ? { outcome } : {}) },
            ...(write ? { cleared_code: "" } : {}),
          });
        if (request.headers.authorization !== "Bearer " + options.token)
          return reject(401, "UNAUTHORIZED");
        if (
          request.headers["x-rent-operation-version"] !== "1.0" ||
          request.headers["x-rent-contract-version"] !==
            capability.contract_version ||
          request.raw.url?.includes("?")
        )
          return reject(400, "INVALID_REQUEST");
        let subject: string;
        try {
          admission ??= createAdmission(
            {
              audience: options.origin(),
              gateways: [
                {
                  client_id: options.client.id,
                  key_id: options.keyId,
                  public_key: options.publicKey,
                },
              ],
            },
            [options.client],
          );
          subject = admission.verify(request, options.client, write);
          validatePayload(
            capability.inputs,
            request.body as Record<string, string>,
          );
        } catch (error) {
          const failure = error as { status?: number; code?: string };
          return reject(
            failure.status ?? 400,
            failure.code ?? "INVALID_REQUEST",
          );
        }
        const cancellation = new AbortController();
        request.raw.once("aborted", () => cancellation.abort());
        let providerStatus: number | undefined;
        let providerCode: string | undefined;
        const load = providerLoader(root, {
          fetch: async (target: string | URL, init: RequestInit) => {
            if (new URL(target).origin !== options.origin())
              throw new Error("Owned fixture origin required");
            const response = await fetch(target, {
              ...init,
              signal: AbortSignal.any([
                init.signal ?? AbortSignal.timeout(5000),
                cancellation.signal,
              ]),
            });
            providerStatus = response.status;
            if (!response.ok) {
              const body = (await response
                .clone()
                .json()
                .catch(() => null)) as { error?: { code?: string } } | null;
              providerCode = body?.error?.code;
            }
            return response;
          },
        });
        const create = load(join(root, "integrations/servinexa/tenant-api.ts"))
          .createTenantMenuAdapter as (source: {
          origin: string;
          token: string;
          allowLocalHttp: boolean;
        }) => (
          operation: string,
          inputs: Record<string, string>,
          context: { subject: string },
        ) => Promise<object>;
        try {
          return await create({
            origin: options.origin(),
            token: options.token,
            allowLocalHttp: true,
          })(capability.id, request.body as Record<string, string>, {
            subject,
          });
        } catch {
          if (
            providerStatus &&
            [400, 401, 403, 404, 409].includes(providerStatus)
          )
            return reject(
              providerStatus,
              providerCode ??
                (
                  {
                    400: "INVALID_REQUEST",
                    401: "UNAUTHORIZED",
                    403: "FORBIDDEN",
                    404: "NOT_FOUND",
                    409: "LEASE_NOT_ACTIVE",
                  } as Record<number, string>
                )[providerStatus]!,
            );
          return reject(
            500,
            write ? "ENROLLMENT_OUTCOME_UNKNOWN" : "INTERNAL_ERROR",
            "unknown",
          );
        }
      },
    });
  }
}

export function contractNativeRentBindings(options: {
  tenant: string;
  revision: string;
  origin: string;
  reference: string;
  issuer: string;
  clientId: string;
  keyId: string;
  signingReference: string;
  capabilities: readonly CapabilityVersion[];
  timeout_ms?: number;
}): HttpIntegration[] {
  const rejections: Record<string, string[]> = {
    "400": ["INVALID_REQUEST", "INVALID_CURSOR"],
    "401": ["UNAUTHORIZED", "TENANT_ADMISSION_REQUIRED"],
    "403": ["FORBIDDEN"],
    "404": ["NOT_FOUND"],
    "409": [
      "CONFIRMATION_REQUIRED",
      "ENROLLMENT_CANCELLED",
      "LEASE_NOT_ACTIVE",
    ],
    "413": ["INVALID_REQUEST"],
    "415": ["INVALID_REQUEST"],
  };
  return options.capabilities.map((capability) => ({
    tenant_id: options.tenant,
    integration_revision: options.revision,
    capability_id: capability.id,
    version: capability.contract_version,
    capability_digest: digest(capability),
    transport: {
      method: "POST",
      path:
        "/api/v1/tenant/operations/" +
        capability.id.replace("rent.tenant.", ""),
      ...(capability.policy.effect === "read"
        ? { read_only: true as const }
        : {}),
    },
    connector: {
      name: "Owned contract-native fixture",
      base_url: options.origin,
      auth_type: "bearer",
      auth_secret: options.reference,
      auth_header: "Authorization",
      auth_location: "header",
      auth_username_secret: null,
      headers: {
        accept: "application/json",
        "x-rent-operation-version": "1.0",
        "x-rent-contract-version": capability.contract_version,
      },
      header_secrets: {},
      query_params: {},
      timeout_seconds: (options.timeout_ms ?? 5000) / 1000,
    },
    egress: {
      origin: options.origin,
      addresses: ["127.0.0.1"],
      local_fixture: true,
    },
    context_headers: { "x-rent-tenant-subject": "subject" },
    request_proof: {
      profile: "ed25519_request_jwt_v1",
      header: "x-rent-tenant-admission",
      private_key_reference: options.signingReference,
      key_id: options.keyId,
      issuer: options.issuer,
      audience: options.origin,
      claims: { client_id: options.clientId },
    },
    sensitive_inputs:
      capability.policy.effect === "write" ? ["invitation_code"] : [],
    body_parameters: Object.fromEntries(
      Object.keys(capability.inputs.properties).map((name) => [name, name]),
    ),
    output_parameters: Object.fromEntries(
      Object.keys(capability.outputs.properties).map((name) => [
        name,
        "/" + name,
      ]),
    ),
    success_statuses: [200],
    definitive_failure_statuses: Object.keys(rejections).map(Number),
    failure_codes: {
      "401": "FORBIDDEN",
      "403": "FORBIDDEN",
      "404": "FORBIDDEN",
    },
    failure_response: Object.fromEntries(
      Object.entries(rejections).map(([status, codes]) => [
        status,
        {
          "/error/code": codes,
          ...(capability.policy.effect === "write"
            ? { "/error/outcome": "not_applied", "/cleared_code": "" }
            : {}),
        },
      ]),
    ),
    success_contract:
      "Provider-owned normalized output matches the exact capability contract.",
    failure_contract:
      "Recognized service rejection envelope proves this request was not applied.",
  }));
}

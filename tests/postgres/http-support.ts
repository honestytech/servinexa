import {
  cloneJson,
  digest,
  parseCapability,
  parseExperience,
} from "@servinexa/contracts";
import { DevelopmentAuthenticator } from "../../apps/api/src/infrastructure/development-auth.js";
import { TrustedExecutionService } from "../../apps/api/src/application/execution.js";
import {
  parseConnector,
  safeMethods,
} from "../../apps/api/src/application/connectors.js";
import {
  HttpCapabilityExecutor,
  type HttpExecutorOptions,
  type HttpIntegration,
  type SecretProvider,
} from "../../apps/api/src/infrastructure/http-capabilities.js";
import { roles, system, TOKENS } from "./support.js";
import { SECRET } from "../http/fixtures.js";

export function httpSystem(
  schema: string,
  origin: string,
  method = "GET",
  auth = "bearer",
  executorOptions: Partial<HttpExecutorOptions> = {},
) {
  const base = system(schema);
  const bundles = cloneJson(base.bundles),
    lookup = cloneJson(base.capabilities[0]!),
    submit = cloneJson(base.capabilities[1]!);
  lookup.execution = {
    kind: "http",
    integration_revision: "fixture.lookup",
    method: method as "GET",
    path: "/status/{identifier}",
  };
  submit.execution = {
    kind: "http",
    integration_revision: "fixture.submit",
    method: "POST",
    path: "/requests",
  };
  const definition = parseExperience(bundles["status-inquiry"]!.experience);
  if (!safeMethods.has(method)) {
    lookup.policy = {
      effect: "write",
      risk: "R1",
      confirmation_required: true,
    };
    const node = definition.nodes.lookup!;
    if (node.type !== "action") throw new Error("Invalid fixture");
    node.confirmation_required = true;
    node.authorization.permission = "request.submit";
  }
  if (method === "HEAD") {
    lookup.outputs = {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    };
    const node = definition.nodes.lookup!,
      done = definition.nodes.done!;
    if (node.type !== "action" || done.type !== "end")
      throw new Error("Invalid fixture");
    node.outputs = {};
    delete done.display;
  }
  bundles["status-inquiry"]!.experience = cloneJson(definition);
  const capabilities = [lookup, submit].map(parseCapability);
  const revised = new DevelopmentAuthenticator(
    new Map(
      roles.map((role) => {
        const old = base.auth.verify(
          TOKENS[role],
          role === "worker"
            ? "executor"
            : role === "reconciler"
              ? "reconciler"
              : "customer",
          1000,
        );
        return [
          TOKENS[role],
          safeMethods.has(method)
            ? old
            : {
                ...old,
                grants:
                  role === "denied"
                    ? []
                    : capabilities.map((cap) => ({
                        capability_id: cap.id,
                        version: "1.0",
                        permission: "request.submit",
                        risks: ["R1"],
                      })),
              },
        ];
      }),
    ),
  );
  const options = { ...base.options, capabilities, authenticator: revised };
  const connector = parseConnector({
    base_url: origin,
    auth_type: auth,
    ...(auth !== "none" ? { auth_secret: "CONNECTOR_FIXTURE_HTTP" } : {}),
    ...(auth === "basic"
      ? { auth_username_secret: "CONNECTOR_FIXTURE_USERNAME" }
      : {}),
    auth_header: ["header", "api_key"].includes(auth)
      ? "X-API-Key"
      : "Authorization",
    headers: { "X-Fixture": "approved" },
    query_params: { locale: "en" },
    timeout_seconds: 1,
  });
  const integrations: HttpIntegration[] = capabilities.map((cap) => {
    if (cap.execution.kind !== "http") throw new Error("Invalid fixture");
    return {
      tenant_id: "default",
      capability_id: cap.id,
      version: cap.contract_version,
      integration_revision: cap.execution.integration_revision,
      capability_digest: digest(cap),
      connector,
      egress: { origin, addresses: ["127.0.0.1"], local_fixture: true },
      success_contract:
        "Fixture 200 and typed output fields indicate completed execution.",
      path_parameters:
        cap.id === "demo.lookup" ? { identifier: "identifier" } : {},
      query_parameters:
        cap.id === "demo.lookup" && safeMethods.has(method)
          ? { key: "identifier" }
          : {},
      body_parameters:
        cap.id === "demo.lookup"
          ? safeMethods.has(method)
            ? {}
            : { identifier: "identifier" }
          : { category: "category", description: "description" },
      output_parameters:
        cap.id === "demo.lookup"
          ? method === "HEAD"
            ? {}
            : { status: "/result/state" }
          : { reference: "/reference" },
    };
  });
  const secrets: SecretProvider = {
    resolve: (tenant, revision, reference) => {
      if (
        tenant !== "default" ||
        !["fixture.lookup", "fixture.submit"].includes(revision)
      )
        throw new Error("Unavailable scoped secret");
      if (reference === "CONNECTOR_FIXTURE_HTTP") return SECRET;
      if (reference === "CONNECTOR_FIXTURE_USERNAME") return "fixture-user";
      throw new Error("Unknown reference");
    },
  };
  const executorConfig: HttpExecutorOptions = {
    capabilities,
    integrations,
    secrets,
    resultKey: base.options.resultKey,
    enableNonproduction: true,
    ...executorOptions,
  };
  return {
    ...base,
    bundles,
    capabilities,
    auth: revised,
    options,
    integrations,
    secrets,
    service: new TrustedExecutionService(options),
    executorConfig,
    executor: new HttpCapabilityExecutor(executorConfig),
  };
}

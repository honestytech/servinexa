import { digest, parseCapability, type JsonObject } from "@servinexa/contracts";
import {
  ControlRejected,
  type IntegrationValidator,
} from "../application/control-plane.js";
import {
  HttpCapabilityExecutor,
  type HttpIntegration,
} from "./http-capabilities.js";
import { ConnectorError } from "../application/connectors.js";

export class DisabledHttpConfiguration implements IntegrationValidator {
  constructor(private readonly resultKey: Uint8Array) {}
  validate(source: unknown, configuration: unknown) {
    const capability = parseCapability(source);
    if (
      configuration === null ||
      typeof configuration !== "object" ||
      Array.isArray(configuration)
    )
      throw new ControlRejected(422, "INVALID_HTTP_CONFIGURATION");
    const value = configuration as JsonObject;
    const allowed = new Set([
      "connector",
      "egress",
      "success_contract",
      "path_parameters",
      "query_parameters",
      "body_parameters",
      "output_parameters",
      "success_statuses",
      "definitive_failure_statuses",
      "failure_contract",
      "provider_idempotency",
      "idempotency_contract",
      "request_limit",
      "response_limit",
    ]);
    if (Object.keys(value).some((key) => !allowed.has(key)))
      throw new ControlRejected(422, "TRUSTED_CONFIGURATION_FIELD");
    if ((value.egress as JsonObject | undefined)?.local_fixture === true)
      throw new ControlRejected(422, "FIXTURE_EGRESS_FORBIDDEN");
    // Reuse the real registry validator, but never resolve a secret, approve governance or open a connection.
    try {
      new HttpCapabilityExecutor({
        capabilities: [capability],
        resultKey: this.resultKey,
        enableNonproduction: false,
        secrets: {
          resolve: () => {
            throw new Error("Production secrets disabled");
          },
        },
        integrations: [
          {
            ...value,
            tenant_id: "configuration.only",
            capability_id: capability.id,
            version: capability.contract_version,
            integration_revision:
              capability.execution.kind === "http"
                ? capability.execution.integration_revision
                : "",
            capability_digest: digest(capability),
          } as unknown as HttpIntegration,
        ],
      });
    } catch (error) {
      if (error instanceof ConnectorError)
        throw new ControlRejected(422, "INVALID_HTTP_CONFIGURATION");
      throw error;
    }
  }
}

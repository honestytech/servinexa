import { ConnectorError } from "./connectors.js";

export interface ProtectedHttpHeaderPolicy {
  connectorHeaderNames?: readonly string[];
  contextHeaderNames?: readonly string[];
  requestProofHeader?: string;
}

export function validateProtectedHttpHeaderOwnership(
  connectorHeaders: readonly string[],
  contextHeaders: readonly string[] = [],
  requestProofHeader?: string,
) {
  const names = new Set(connectorHeaders.map((name) => name.toLowerCase()));
  if (
    names.has("accept-encoding") ||
    names.has("x-servinexa-invocation-id") ||
    contextHeaders.some((name) => names.has(name.toLowerCase())) ||
    (requestProofHeader !== undefined &&
      [...names, ...contextHeaders.map((name) => name.toLowerCase())].includes(
        requestProofHeader.toLowerCase(),
      ))
  )
    throw new ConnectorError("InvalidHttpIntegration");
}

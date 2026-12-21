import { ConnectorError, type Connector } from "./connectors.js";

export interface ProtectedHttpHeaderPolicy {
  connectorHeaderNames?: readonly string[];
  contextHeaderNames?: readonly string[];
  requestProofHeader?: string;
}

export function validateManagedHttpHeaderOwnership(
  connector: Pick<Connector, "auth_type" | "auth_header">,
  policy: ProtectedHttpHeaderPolicy,
) {
  const authenticationHeader =
    connector.auth_type === "none"
      ? undefined
      : connector.auth_type === "bearer" || connector.auth_type === "basic"
        ? "authorization"
        : connector.auth_header.toLowerCase();
  const protectedHeaders = policy.connectorHeaderNames ?? [];
  if (
    authenticationHeader !== undefined &&
    protectedHeaders.some((name) => name.toLowerCase() === authenticationHeader)
  )
    throw new ConnectorError("InvalidHttpIntegration");
  validateProtectedHttpHeaderOwnership(
    [
      ...protectedHeaders,
      connector.auth_header,
      ...(authenticationHeader ? [authenticationHeader] : []),
    ],
    policy.contextHeaderNames,
    policy.requestProofHeader,
  );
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

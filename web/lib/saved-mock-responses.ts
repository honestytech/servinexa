import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  validatePayload,
  type FlowValue,
} from "@servinexa/contracts";

export async function savedMockResponses(
  client: ControlClient,
  appId: string,
  capabilities: string,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const items = (parseJson(capabilities) as unknown[]).map(parseCapability);
  const responses: Record<string, string> = {};
  for (const cap of items) {
    signal.throwIfAborted();
    const integration = await client.latestMockResponse(
      appId,
      digest(cap),
      signal,
    );
    if (!integration) continue;
    if (
      integration.mode !== "mock" ||
      integration.capability !== canonicalJson(cap)
    )
      throw new Error("INVALID_MOCK_CAPABILITY");
    validatePayload(
      cap.outputs,
      parseJson(integration.response) as Record<string, FlowValue>,
    );
    responses[`${cap.id}:${cap.contract_version}`] = integration.response;
  }
  return responses;
}

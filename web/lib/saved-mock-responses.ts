import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  validatePayload,
  type ConnectIntegration,
  type FlowValue,
  type Page,
} from "@servinexa/contracts";

export async function savedMockResponses(
  client: ControlClient,
  appId: string,
  capabilities: string,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const items = (parseJson(capabilities) as unknown[]).map(parseCapability);
  const contracts = new Map(items.map((cap) => [canonicalJson(cap), cap]));
  const responses: Record<string, string> = {};
  if (!contracts.size) return responses;
  let offset = 0;
  // Integration pages are newest revision first; never replace the first exact match.
  for (let page = 0; page < 20; page++) {
    signal.throwIfAborted();
    const result = await client.request<Page<ConnectIntegration>>(
      `/connect/apps/${encodeURIComponent(appId)}/integrations?mode=mock&limit=100&offset=${offset}`,
      undefined,
      "GET",
      signal,
    );
    for (const integration of result.items) {
      const cap = contracts.get(integration.capability);
      if (!cap || integration.mode !== "mock") continue;
      const key = `${cap.id}:${cap.contract_version}`;
      if (Object.hasOwn(responses, key)) continue;
      validatePayload(
        cap.outputs,
        parseJson(integration.response) as Record<string, FlowValue>,
      );
      responses[key] = integration.response;
    }
    if (Object.keys(responses).length === contracts.size) return responses;
    offset += result.items.length;
    if (offset >= result.total) return responses;
    if (!result.items.length) break;
  }
  throw new Error("MOCK_HISTORY_READ_LIMIT");
}

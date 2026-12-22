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
  const responses: ([string, string] | undefined)[] = new Array(items.length);
  let next = 0;
  let failed = false;
  async function loadNext() {
    try {
      while (!failed) {
        signal.throwIfAborted();
        const index = next++;
        const cap = items[index];
        if (!cap) return;
        const integration = await client.latestMockResponse(
          appId,
          digest(cap),
          signal,
        );
        signal.throwIfAborted();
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
        responses[index] = [
          `${cap.id}:${cap.contract_version}`,
          integration.response,
        ];
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(4, items.length) }, loadNext),
  );
  signal.throwIfAborted();
  return Object.fromEntries(
    responses.filter((entry): entry is [string, string] => entry !== undefined),
  );
}

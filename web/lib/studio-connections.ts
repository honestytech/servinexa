import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ConnectIntegration,
  type ExperienceDocument,
} from "@servinexa/contracts";

export type StudioConnection = Pick<
  ConnectIntegration,
  "id" | "mode" | "capability"
>;

export async function readStudioConnections(
  client: ControlClient,
  appId: string,
  ids: string[],
): Promise<StudioConnection[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  if (unique.length > 64 || unique.some((id) => !/^[a-f0-9]{32}$/.test(id)))
    throw new Error("Invalid API connection IDs.");
  const query = new URLSearchParams({ ids: unique.join(",") });
  const result = await client.request<{ items: StudioConnection[] }>(
    `/connect/apps/${appId}/integrations/resolve?${query}`,
  );
  return result.items;
}

export function unresolvedStudioConnections(
  document: ExperienceDocument,
  integrations: StudioConnection[],
): string[] {
  const capabilities = (parseJson(document.capabilities) as unknown[]).map(
    parseCapability,
  );
  return Object.entries(document.api_connections ?? {}).flatMap(([key, id]) => {
    const capability = capabilities.find(
      (item) => `${item.id}:${item.contract_version}` === key,
    );
    return integrations.some(
      (item) =>
        item.id === id &&
        item.mode === "http" &&
        capability &&
        item.capability === canonicalJson(capability),
    )
      ? []
      : [key];
  });
}

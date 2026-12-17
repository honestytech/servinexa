import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ConnectIntegration,
  type ExperienceDocument,
  type Page,
} from "@servinexa/contracts";

export async function readStudioConnections(
  client: ControlClient,
  appId: string,
): Promise<ConnectIntegration[]> {
  const items: ConnectIntegration[] = [];
  let offset = 0;
  for (;;) {
    const page = await client.request<Page<ConnectIntegration>>(
      `/connect/apps/${appId}/integrations${offset ? `?offset=${offset}` : ""}`,
    );
    items.push(...page.items);
    offset += page.items.length;
    if (
      !page.items.length ||
      !Number.isFinite(page.total) ||
      offset >= page.total
    )
      return items;
  }
}

export function unresolvedStudioConnections(
  document: ExperienceDocument,
  integrations: ConnectIntegration[],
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

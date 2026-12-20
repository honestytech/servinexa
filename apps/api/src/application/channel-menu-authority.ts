import { digest, parseCapability, parseExperience, parseJson } from "@servinexa/contracts";
import type { ChannelPublication } from "./channels.js";
import type { CapabilityGrant } from "./authorization.js";

export function menuIntegrations<T extends {
  capability_id: string;
  version: string;
  capability_digest: string;
}>(publication: ChannelPublication, integrations: readonly T[]): T[] {
  const source = parseJson(publication.version.capabilities);
  if (!Array.isArray(source)) return [];
  const capabilities = source.map(parseCapability);
  return integrations.filter(integration => capabilities.some(capability =>
    integration.capability_id === capability.id &&
    integration.version === capability.contract_version &&
    integration.capability_digest === digest(capability)));
}

export function approvedMenuOperations(
  publication: ChannelPublication,
  integrations: readonly {
    tenant_id: string;
    capability_id: string;
    version: string;
    capability_digest: string;
  }[],
  grants: readonly CapabilityGrant[] = [],
): boolean {
  const source = parseJson(publication.version.capabilities);
  if (!Array.isArray(source)) return false;
  const capabilities = source.map(parseCapability);
  if (!capabilities.every(capability => {
    return integrations.some(integration =>
      integration.tenant_id === publication.tenant_id &&
      integration.capability_id === capability.id &&
      integration.version === capability.contract_version &&
      integration.capability_digest === digest(capability),
    );
  })) return false;
  const definition = parseExperience(parseJson(publication.version.definition));
  return Object.values(definition.nodes).every(node => {
    if (node.type !== "action") return true;
    const ref = definition.capability_refs[node.capability];
    const capability = ref && capabilities.find(item => item.id === ref.id && item.contract_version === ref.version);
    return !!capability && grants.some(grant =>
      grant.capability_id === capability.id && grant.version === capability.contract_version &&
      grant.permission === node.authorization.permission && grant.risks.includes(capability.policy.risk));
  });
}

import { canonicalJson, digest, parseCapability, parseExperience, parseJson } from "@servinexa/contracts";
import type { ChannelPublication } from "./channels.js";
import type { CapabilityGrant } from "./authorization.js";

export type MenuSensitiveInput = ({
  capability_digest: string;
} | {
  publication_digest: string;
}) & {
  fields: string[];
};

// Retained template policies, integration policies and one publication policy.
export const maxMenuPrivacyPolicies = 64 + 64 + 1;
export const maxMenuPrivacyFields = 64 * 256 + 64 * 32 + 256;

export function mergeMenuSensitiveInputs(...policies: readonly MenuSensitiveInput[][]): MenuSensitiveInput[] {
  const merged = new Map<string, MenuSensitiveInput>();
  for (const input of policies.flat()) {
    const key = "capability_digest" in input ? "capability:" + input.capability_digest : "publication:" + input.publication_digest;
    const previous = merged.get(key);
    merged.set(key, {...input, fields: [...new Set([...(previous?.fields ?? []), ...input.fields])]});
  }
  return [...merged.values()];
}

export function hasUnsupportedSensitiveDefaults(definition: ReturnType<typeof parseExperience>): boolean {
  return Object.values(definition.variables).some(variable =>
    variable.sensitivity === "sensitive" && variable.default !== undefined && variable.default !== "");
}

export function menuSensitiveInputs(
  publication: ChannelPublication,
  integrations: readonly {
    tenant_id: string;
    capability_id: string;
    version: string;
    capability_digest: string;
    sensitive_inputs?: readonly string[];
  }[],
): MenuSensitiveInput[] {
  const source = parseJson(publication.version.definition);
  const definition = parseExperience(source);
  const nodes = Object.values(definition.nodes);
  const collects = nodes.some(node => node.type === "collect");
  const policy = collects ? integrations : menuIntegrations(publication, integrations);
  const inputs: MenuSensitiveInput[] = policy.filter(item => item.tenant_id === publication.tenant_id && item.sensitive_inputs?.length)
    .map(item => ({capability_digest: item.capability_digest, fields: [...item.sensitive_inputs!]}));
  const fields = Object.entries(definition.variables)
    .filter(([, variable]) => variable.sensitivity === "sensitive")
    .map(([name]) => name);
  if (fields.length)
    inputs.push({publication_digest: digest(source), fields});
  return inputs;
}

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
    sensitive_inputs?: readonly string[];
  }[],
  grants: readonly CapabilityGrant[] = [],
  retainedInputs: readonly MenuSensitiveInput[] = [],
  approvedDefinitions: readonly ReturnType<typeof parseExperience>[] = [],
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
  if (hasUnsupportedSensitiveDefaults(definition)) return false;
  const protectedIntegrations = integrations.filter(integration =>
    integration.tenant_id === publication.tenant_id && integration.sensitive_inputs?.length);
  const protectedFields = new Set([
    ...protectedIntegrations.flatMap(integration => integration.sensitive_inputs ?? []),
    ...retainedInputs.flatMap(input => input.fields),
  ]);
  const canWrite = (variable: string, approved: (previous: ReturnType<typeof parseExperience>) => boolean) =>
    !protectedFields.size || definition.variables[variable]?.sensitivity === "sensitive" ||
    (!protectedFields.has(variable) && approvedDefinitions.some(previous =>
      previous.variables[variable]?.sensitivity === "public" &&
      canonicalJson(previous.variables[variable]) === canonicalJson(definition.variables[variable]) &&
      approved(previous)));
  return Object.entries(definition.nodes).every(([id, node]) => {
    if (node.type === "collect")
      return canWrite(node.variable, previous => {
        const approved = previous.nodes[id];
        return approved?.type === "collect" && approved.variable === node.variable;
      });
    if (node.type === "menu") {
      if (node.list && !canWrite(node.list.selected_variable, previous => {
        const approved = previous.nodes[id];
        const source = definition.variables[node.list!.variable];
        const priorSource = approved?.type === "menu" && approved.list
          ? previous.variables[approved.list.variable] : undefined;
        return approved?.type === "menu" && !!approved.list &&
          approved.list.selected_variable === node.list!.selected_variable &&
          approved.list.variable === node.list!.variable && approved.list.value_field === node.list!.value_field &&
          source?.type === "array" && priorSource?.type === "array" &&
          source.max_items <= priorSource.max_items &&
          canonicalJson({...source, max_items: priorSource.max_items}) === canonicalJson(priorSource);
      })) return false;
      return node.choices.every(choice =>
        Object.entries(choice.assign ?? {}).every(([variable, value]) => canWrite(variable, previous => {
          const approved = previous.nodes[id];
          const mapping = approved?.type === "menu" && approved.choices.find(item => item.id === choice.id)?.assign;
          return !!mapping && Object.hasOwn(mapping, variable) && canonicalJson(mapping[variable]) === canonicalJson(value);
        })) &&
        Object.entries(choice.assign_from ?? {}).every(([variable, source]) => canWrite(variable, previous => {
          const approved = previous.nodes[id];
          return approved?.type === "menu" &&
            approved.choices.find(item => item.id === choice.id)?.assign_from?.[variable] === source &&
            canonicalJson(previous.variables[source]) === canonicalJson(definition.variables[source]);
        })));
    }
    if (node.type !== "action") return true;
    const ref = definition.capability_refs[node.capability];
    const capability = ref && capabilities.find(item => item.id === ref.id && item.contract_version === ref.version);
    const registrations = capability && integrations.filter(integration =>
      integration.tenant_id === publication.tenant_id &&
      integration.capability_id === capability.id && integration.version === capability.contract_version &&
      integration.capability_digest === digest(capability));
    const protectedOutputs = new Set(approvedDefinitions.flatMap(previous =>
      Object.values(previous.nodes).flatMap(approved => {
        if (approved.type !== "action") return [];
        const previousRef = previous.capability_refs[approved.capability];
        if (previousRef?.id !== ref?.id || previousRef?.version !== ref?.version) return [];
        return Object.entries(approved.outputs).filter(([, variable]) =>
          previous.variables[variable]?.sensitivity === "sensitive" || protectedFields.has(variable))
          .map(([field]) => field);
      })));
    return [...protectedOutputs].every(field =>
      !!node.outputs[field] && definition.variables[node.outputs[field]!]!.sensitivity === "sensitive") &&
      !!capability && !!registrations && registrations.every(integration =>
      (integration.sensitive_inputs ?? []).every(field =>
        !!node.inputs[field] && definition.variables[node.inputs[field]!]?.sensitivity === "sensitive")) &&
      grants.some(grant =>
      grant.capability_id === capability.id && grant.version === capability.contract_version &&
      grant.permission === node.authorization.permission && grant.risks.includes(capability.policy.risk));
  });
}

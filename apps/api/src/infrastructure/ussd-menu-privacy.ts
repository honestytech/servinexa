import type { Pool, PoolClient } from "pg";
import { canonicalJson, digest, parseExperience, parseJson, type StudioVersion } from "@servinexa/contracts";
import type { ChannelPublication } from "../application/channels.js";
import { maxMenuPrivacyPolicies, menuSensitiveInputs, mergeMenuSensitiveInputs } from "../application/channel-menu-authority.js";
import { ControlRejected } from "../application/control-policy.js";
import type { NativeUssdConnection } from "../config/native-ussd.js";

type Privacy = {
  inputs: ReturnType<typeof menuSensitiveInputs>;
  definitions: ReturnType<typeof parseExperience>[];
  publications: string[];
};
const caches = new WeakMap<Pool, Map<string, {revision: number; expires: number; privacy: Privacy}>>();

export function prospectiveUssdPrivacyEligible(
  privacy: Privacy,
  publication: ChannelPublication,
  integrations: NativeUssdConnection["integrations"],
) {
  const definition = parseExperience(parseJson(publication.version.definition));
  const definitions = new Map(privacy.definitions.map(item => [canonicalJson(item), item]));
  definitions.set(canonicalJson(definition), definition);
  const prospective = {
    inputs: mergeMenuSensitiveInputs(privacy.inputs, menuSensitiveInputs(publication, integrations)),
    definitions: [...definitions.values()],
    publications: [...new Set([...privacy.publications, publication.version.id])],
  };
  return prospective.publications.length <= maxMenuPrivacyPolicies &&
    Buffer.byteLength(canonicalJson(prospective, false)) <= 256 * 1024;
}

export async function retainedUssdMenuPrivacy(
  database: Pool | PoolClient,
  publication: ChannelPublication,
  template: NativeUssdConnection,
  now: number,
  namespace: Pool,
  refresh = false,
) {
  let cache = caches.get(namespace);
  if (!cache) { cache = new Map(); caches.set(namespace, cache); }
  const key = canonicalJson([template.tenant_id, template.application_id, template.service_key,
    template.version_id, digest(template.integrations)]);
  const head = (await database.query<{channel_revision: number}>(
    "SELECT channel_revision FROM servinexa_ussd_menu_heads WHERE tenant_id=$1 AND application_id=$2 AND service_key=$3",
    [template.tenant_id, template.application_id, template.service_key],
  )).rows[0];
  const revision = head?.channel_revision ?? 0;
  const retained = cache.get(key);
  if (!refresh && retained?.revision === revision && retained.expires > now) {
    cache.delete(key); cache.set(key, retained);
    return retained.privacy;
  }
  const versions = (await database.query<{document: string}>(
    `SELECT document FROM studio_versions WHERE application_id=$2 AND id IN (
       SELECT $4::text
       UNION SELECT publication_id FROM servinexa_ussd_menu_heads
         WHERE tenant_id=$1 AND application_id=$2 AND service_key=$3
       UNION SELECT s.document::jsonb->>'version_id' FROM connect_ussd_sessions s
         JOIN connect_bindings b ON b.id=s.binding_id
           AND b.tenant_id=s.tenant_id AND b.application_id=s.application_id
         WHERE s.tenant_id=$1 AND s.application_id=$2 AND b.document::jsonb->>'service_key'=$3
           AND s.document::jsonb->>'ended'='false'
           AND (s.document::jsonb->>'started_at')::double precision>$5
     ) ORDER BY id LIMIT $6`,
    [template.tenant_id, template.application_id, template.service_key, template.version_id, now - 3600,
      maxMenuPrivacyPolicies + 1],
  )).rows.map(row => JSON.parse(row.document) as StudioVersion);
  const privacy = {
    inputs: mergeMenuSensitiveInputs(...versions.map(version =>
      menuSensitiveInputs({...publication, version}, template.integrations))),
    definitions: [...new Map(versions.map(version => {
      const definition = parseExperience(parseJson(version.definition));
      return [canonicalJson(definition), definition] as const;
    })).values()],
    publications: versions.map(version => version.id),
  };
  if (versions.length > maxMenuPrivacyPolicies || Buffer.byteLength(canonicalJson(privacy, false)) > 256 * 1024)
    throw new ControlRejected(503, "NATIVE_USSD_RUNTIME_CAPACITY");
  cache.delete(key);
  while (cache.size >= 64) cache.delete(cache.keys().next().value!);
  cache.set(key, {revision, expires: now + 30, privacy});
  return privacy;
}

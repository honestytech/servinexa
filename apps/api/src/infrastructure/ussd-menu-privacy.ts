import type { Pool, PoolClient } from "pg";
import { parseExperience, parseJson, type StudioVersion } from "@servinexa/contracts";
import type { ChannelPublication } from "../application/channels.js";
import { menuSensitiveInputs, mergeMenuSensitiveInputs } from "../application/channel-menu-authority.js";
import type { NativeUssdConnection } from "../config/native-ussd.js";

export async function retainedUssdMenuPrivacy(
  database: Pool | PoolClient,
  publication: ChannelPublication,
  template: NativeUssdConnection,
  now: number,
) {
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
     )`,
    [template.tenant_id, template.application_id, template.service_key, template.version_id, now - 3600],
  )).rows.map(row => JSON.parse(row.document) as StudioVersion);
  return {
    inputs: mergeMenuSensitiveInputs(...versions.map(version =>
      menuSensitiveInputs({...publication, version}, template.integrations))),
    definitions: versions.map(version => parseExperience(parseJson(version.definition))),
  };
}

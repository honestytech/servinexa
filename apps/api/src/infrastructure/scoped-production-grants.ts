import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import { digest } from "@servinexa/contracts";
import type {
  ProductionGrantDecision,
  ProductionGlobalStandingRule,
  ProductionMarketScope,
  ProductionStandingRule,
  ProductionWorkspaceSuspension,
  ScopedProductionGrant,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import type {
  GrantCursor,
  ScopedGrantTransaction,
  ScopedProductionGrantRepository,
} from "../application/scoped-production-grants.js";
import { ControlRejected } from "../application/control-policy.js";
import { productionTransactionError } from "./production-transaction.js";
import { lockProductionWorkspaceSchema, provisionProductionWorkspaceIndexes, verifyProductionWorkspaceIndexes } from "./scoped-production-indexes.js";
import { provisionMetaWorkflowInputAuthority, verifyMetaWorkflowInputAuthority } from "./meta-workflow-schema.js";
import { provisionManagedConnectionReads } from "./managed-connection-read-schema.js";
export { ProductionTransactionRetryRequired as ScopedProductionGrantRetryRequired } from "./production-transaction.js";

const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/scoped-production/0001_grants.sql",
      import.meta.url,
    ),
    "utf8",
  );
const suspensionMigration = () =>
  readFileSync(
    new URL(
      "../../migrations/scoped-production/0002_workspace_suspension.sql",
      import.meta.url,
    ),
    "utf8",
  );
const schemaDigest = (source = migration()) =>
  createHash("sha256").update(source).digest("hex");
const globalRuleMigration = () =>
  readFileSync(
    new URL(
      "../../migrations/scoped-production/0003_global_standing_rules.sql",
      import.meta.url,
    ),
    "utf8",
  );
const extensions = () => [
  {
    table: "servinexa_customer_channel_menu_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0005_customer_channel_menus.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_local_ussd_identity_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0006_local_ussd_identity.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_channel_menu_head_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0007_channel_menu_heads.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_channel_controls_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0008_channel_controls.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_meta_runtime_cache_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0009_meta_runtime_cache.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_binding_history_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0010_binding_history.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_publication_privacy_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0011_publication_privacy.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_managed_connection_reads_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0012_managed_connection_reads.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_mock_response_reads_metadata",
    source: readFileSync(new URL("../../migrations/scoped-production/0013_mock_response_reads.sql", import.meta.url), "utf8"),
  },
  {
    table: "servinexa_production_suspension_metadata",
    source: suspensionMigration(),
  },
  {
    table: "servinexa_production_global_rule_metadata",
    source: globalRuleMigration(),
  },
];
const conflict = (): never => {
  throw new ControlRejected(409, "PRODUCTION_GRANT_CONFLICT");
};
const key = (target: ScopedProductionTarget) => [
  target.tenant_id,
  target.application_id,
  target.binding_id,
  target.publication_id,
];
const globalRuleKey = (profileId: string, market: ProductionMarketScope) =>
  `production.global.rule:${profileId}:${digest(market)}`;

export async function verifyScopedProductionGrantSchema(
  pool: Pick<Pool, "query">,
) {
  await verifyGrantSchema(pool);
  for (const extension of extensions()) {
    const rows = (
      await pool.query(
        `SELECT digest FROM ${extension.table} WHERE singleton=true`,
      )
    ).rows;
    if (rows.length !== 1 || rows[0].digest !== schemaDigest(extension.source))
      throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  }
  await pool.query(`SELECT s.tenant_id,s.revision,s.state,s.document,e.revision,e.document
    FROM servinexa_production_workspace_suspensions s
    CROSS JOIN servinexa_production_workspace_suspension_events e LIMIT 0`);
  await pool.query(`SELECT r.market_profile_id,r.market_key,r.revision,r.document,e.revision,e.document
    FROM servinexa_production_global_standing_rules r
    CROSS JOIN servinexa_production_global_standing_rule_events e LIMIT 0`);
  await verifyProductionWorkspaceIndexes(pool);
  await verifyChannelControlSchema(pool);
  await verifyChannelOwnership(pool);
  const history = (await pool.query(
    `SELECT i.indisvalid,i.indisready,i.indisunique,i.indnkeyatts,i.indnatts,am.amname,
      pg_get_expr(i.indpred,i.indrelid) predicate,
      pg_get_indexdef(i.indexrelid,1,true) application,
      pg_get_indexdef(i.indexrelid,2,true) publication,
      pg_get_indexdef(i.indexrelid,3,true) identity
     FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
     WHERE i.indrelid=to_regclass('connect_bindings')
       AND i.indexrelid=to_regclass('connect_binding_publication_history')`,
  )).rows[0];
  const normalizeHistory = (value: string | undefined) => value?.replace(/[\s()]/g, "");
  if (!history?.indisvalid || !history.indisready || history.indisunique || history.amname !== "btree" ||
    history.indnkeyatts !== 3 || history.indnatts !== 3 || history.predicate !== null ||
    history.application !== "application_id" || history.identity !== "id" ||
    normalizeHistory(history.publication) !== "COALESCEdocument::jsonb->>'version_id'::text,version_id::text")
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  const privacy = (await pool.query(
    `SELECT i.indisvalid,i.indisready,i.indisunique,i.indnkeyatts,i.indnatts,am.amname,
      pg_get_expr(i.indpred,i.indrelid) predicate,
      pg_get_indexdef(i.indexrelid,1,true) application,
      pg_get_indexdef(i.indexrelid,2,true) publication
     FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
     WHERE i.indrelid=to_regclass('studio_versions')
       AND i.indexrelid=to_regclass('studio_version_publication_privacy')`,
  )).rows[0];
  if (!privacy?.indisvalid || !privacy.indisready || privacy.indisunique || privacy.amname !== "btree" ||
    privacy.indnkeyatts !== 2 || privacy.indnatts !== 2 || privacy.predicate !== null ||
    privacy.application !== "application_id" ||
    normalizeHistory(privacy.publication) !== "studio_publication_privacy_digestdocument::jsonb->>'definition'::text")
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  const privacyDigest = (await pool.query(
    `SELECT p.provolatile,p.proisstrict,p.proparallel,p.prosecdef,p.proconfig,p.prosrc,l.lanname
     FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
     WHERE p.oid=to_regprocedure('studio_publication_privacy_digest(text)') AND p.prorettype='text'::regtype`,
  )).rows[0];
  if (!privacyDigest || privacyDigest.provolatile !== "i" || !privacyDigest.proisstrict ||
    privacyDigest.proparallel !== "s" || privacyDigest.prosecdef || privacyDigest.proconfig !== null ||
    privacyDigest.lanname !== "sql" ||
    privacyDigest.prosrc.replace(/\s/g, "") !== "SELECTpg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(source,'UTF8')),'hex')")
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  const index = (await pool.query(
    `SELECT i.indisvalid,i.indisready,i.indisunique,i.indnkeyatts,i.indnatts,am.amname,
      pg_get_expr(i.indpred,i.indrelid) predicate,
      pg_get_indexdef(i.indexrelid,1,true) binding,
      pg_get_indexdef(i.indexrelid,2,true) expiry
     FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
     WHERE i.indrelid=to_regclass('connect_channel_sessions')
       AND i.indexrelid=to_regclass('connect_channel_live_binding_expiry')`,
  )).rows[0];
  if (!index?.indisvalid || !index.indisready || index.indisunique || index.amname !== "btree" ||
    index.indnkeyatts !== 2 || index.indnatts !== 2 || index.predicate !== null ||
    index.binding !== "binding_id" ||
    index.expiry?.replace(/[\s()]/g, "") !== "document::jsonb->>'expires_at'::text::doubleprecision")
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  await verifyMetaWorkflowInputAuthority(pool);
}

async function verifyChannelControlSchema(pool: Pick<Pool, "query">) {
  const scope = ["tenant_id:text:true", "application_id:text:true"];
  const control = [...scope, "channel:text:true", "asset:text:true", "revision:integer:true",
    "restricted:boolean:true", "decision_id:text:false"];
  const decision = "FOREIGN KEY (decision_id) REFERENCES servinexa_production_activation_decisions(id) DEFERRABLE INITIALLY DEFERRED";
  const specifications = [
    {name: "servinexa_ussd_menu_heads", fields: [...scope, "service_key:text:true", "binding_id:text:true",
      "publication_id:text:true", "channel_revision:integer:true"], constraints: [
      "PRIMARY KEY (tenant_id,application_id,service_key)",
      "CHECK (channel_revision>0)",
      "FOREIGN KEY (tenant_id,application_id,binding_id,publication_id) REFERENCES servinexa_production_scoped_grants(tenant_id,application_id,binding_id,publication_id)",
    ]},
    {name: "servinexa_channel_controls", fields: control, constraints: [
      "PRIMARY KEY (tenant_id,application_id,channel,asset)",
      "CHECK (revision>0)",
      "CHECK (channel=ANY(ARRAY['whatsapp'::text,'ussd'::text]))",
      decision,
      "FOREIGN KEY (tenant_id,application_id,channel,asset,revision) REFERENCES servinexa_channel_control_events(tenant_id,application_id,channel,asset,revision) DEFERRABLE INITIALLY DEFERRED",
    ]},
    {name: "servinexa_channel_control_events", fields: control, constraints: [
      "PRIMARY KEY (tenant_id,application_id,channel,asset,revision)", "CHECK (revision>0)", decision,
    ]},
  ];
  const names = specifications.map(item => item.name);
  const tables = (await pool.query(`SELECT c.relname,c.relkind,
    ARRAY(SELECT a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text
      FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      ORDER BY a.attnum) fields
    FROM pg_class c WHERE c.oid=ANY(ARRAY(SELECT to_regclass(name) FROM unnest($1::text[]) name))
      AND c.relnamespace=(SELECT relnamespace FROM pg_class WHERE oid=to_regclass('servinexa_scoped_production_metadata'))`,
    [names])).rows;
  for (const specification of specifications) {
    const table = tables.find(item => item.relname === specification.name);
    if (!table || table.relkind !== "r" || JSON.stringify(table.fields) !== JSON.stringify(specification.fields))
      throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  }
  const constraints = (await pool.query(`SELECT c.conrelid::regclass::text relation,
    c.convalidated,pg_get_constraintdef(c.oid) definition,
    COALESCE((SELECT i.indisvalid AND i.indisready FROM pg_index i WHERE i.indexrelid=c.conindid),true) valid_index
    FROM pg_constraint c WHERE c.conrelid=ANY($1::regclass[])`, [names])).rows;
  const normalize = (value: string) => value.replace(/[\s()]/g, "");
  for (const specification of specifications) {
    const actual = constraints.filter(item => item.relation === specification.name);
    if (actual.length !== specification.constraints.length ||
      actual.some(item => !item.convalidated || !item.valid_index) ||
      !specification.constraints.every(expected =>
        actual.some(item => normalize(item.definition) === normalize(expected))))
      throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  }
  const guard = (await pool.query(`SELECT t.tgenabled,t.tgtype,t.tgnargs,t.tgattr::text attributes,
    t.tgqual IS NULL unconditional,t.tgisinternal,p.proname,p.prosrc,p.prosecdef,p.pronargs,
    p.prorettype='trigger'::regtype returns_trigger,l.lanname,p.pronamespace=c.relnamespace same_schema
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    JOIN pg_language l ON l.oid=p.prolang
    WHERE t.tgrelid=to_regclass('servinexa_channel_control_events')
      AND t.tgname='servinexa_channel_control_events_immutable'`)).rows[0];
  const expected = readFileSync(new URL("../../migrations/0001_control_plane.sql", import.meta.url), "utf8")
    .match(/CREATE FUNCTION studio_immutable_record\(\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/)![1]!;
  if (!guard || !["O", "A"].includes(guard.tgenabled) || guard.tgtype !== 27 || guard.tgnargs !== 0 ||
    guard.attributes !== "" || !guard.unconditional || guard.tgisinternal || !guard.same_schema ||
    guard.proname !== "studio_immutable_record" || guard.prosecdef || guard.pronargs !== 0 ||
    !guard.returns_trigger || guard.lanname !== "plpgsql" || schemaDigest(guard.prosrc) !== schemaDigest(expected))
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
}

async function verifyChannelOwnership(pool: Pick<Pool, "query">) {
  const guard = (await pool.query(`SELECT t.tgenabled,t.tgtype,t.tgnargs,t.tgattr::text attributes,
    t.tgqual IS NULL unconditional,t.tgisinternal,p.proname,p.prosrc,p.prosecdef,p.pronargs,
    p.prorettype='trigger'::regtype returns_trigger,l.lanname,p.pronamespace=c.relnamespace same_schema
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    JOIN pg_language l ON l.oid=p.prolang
    WHERE t.tgrelid=to_regclass('connect_bindings') AND t.tgname='connect_channel_owner'`)).rows[0];
  const expected = extensions().find(item => item.table === "servinexa_customer_channel_menu_metadata")!.source
    .match(/CREATE FUNCTION connect_channel_owner_guard\(\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/)![1]!;
  if (!guard || !["O", "A"].includes(guard.tgenabled) || guard.tgtype !== 23 || guard.tgnargs !== 0 ||
    guard.attributes !== "" || !guard.unconditional || guard.tgisinternal || !guard.same_schema ||
    guard.proname !== "connect_channel_owner_guard" || guard.prosecdef || guard.pronargs !== 0 ||
    !guard.returns_trigger || guard.lanname !== "plpgsql" || schemaDigest(guard.prosrc) !== schemaDigest(expected))
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  const normalize = (value: string) => value.replace(/[\s()]/g, "").toLowerCase();
  const account = "document::jsonb->>'account_id'::text";
  const mode = "document::jsonb->>'account_mode'::text";
  const execution = "document::jsonb->>'execution_mode'::text";
  const specifications = [
    {name: "connect_binding_account", unique: true, keys: [account],
      predicate: `${account} is not null and ${mode} is distinct from 'business_owned'::text`},
    {name: "connect_binding_account_version", unique: true, keys: [account, "version_id"],
      predicate: `${mode}='business_owned'::text`},
    {name: "connect_binding_code", unique: true, keys: ["tenant_id", "service_key", "version_id"],
      predicate: "service_key is not null"},
    {name: "connect_binding_local_code", unique: true, keys: ["tenant_id", "service_key"],
      predicate: `service_key is not null and ${execution} is distinct from 'production'::text`},
    {name: "connect_binding_account_lookup", unique: false, keys: [account],
      predicate: `${account} is not null`},
  ];
  const indexes = (await pool.query(`SELECT c.relname,i.indisvalid,i.indisready,i.indisunique,
    i.indnkeyatts,i.indnatts,am.amname,pg_get_expr(i.indpred,i.indrelid) predicate,
    ARRAY(SELECT pg_get_indexdef(i.indexrelid,n,true) FROM generate_series(1,i.indnkeyatts) n) keys
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
    WHERE i.indrelid=to_regclass('connect_bindings') AND c.relname=ANY($1::text[])`,
    [specifications.map(item => item.name)])).rows;
  for (const specification of specifications) {
    const index = indexes.find(item => item.relname === specification.name);
    if (!index?.indisvalid || !index.indisready || index.indisunique !== specification.unique ||
      index.amname !== "btree" || index.indnkeyatts !== specification.keys.length ||
      index.indnatts !== specification.keys.length || typeof index.predicate !== "string" ||
      normalize(index.predicate) !== normalize(specification.predicate) ||
      index.keys?.length !== specification.keys.length ||
      !specification.keys.every((key, offset) => normalize(index.keys[offset]) === normalize(key)))
      throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  }
}

async function verifyGrantSchema(pool: Pick<Pool, "query">) {
  const rows = (
    await pool.query(
      "SELECT digest FROM servinexa_scoped_production_metadata WHERE singleton=true",
    )
  ).rows;
  if (rows.length !== 1 || rows[0].digest !== schemaDigest())
    throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
  await pool.query(`SELECT g.tenant_id,g.application_id,g.binding_id,g.publication_id,g.revision,g.state,g.expires_at,g.document,
    r.market_key,r.revision,r.document,e.revision,e.document,q.request_digest,d.document
    FROM servinexa_production_scoped_grants g
    CROSS JOIN servinexa_production_standing_rules r
    CROSS JOIN servinexa_production_standing_rule_events e
    CROSS JOIN servinexa_production_activation_requests q
    CROSS JOIN servinexa_production_activation_decisions d LIMIT 0`);
}

export async function provisionScopedProductionGrantSchema(
  pool: Pool,
  approval: string,
) {
  if (approval !== "scoped-production-grants-additive-v1")
    throw new Error(
      "Explicit additive scoped Production grant schema approval required",
    );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '10s'",
    );
    await lockProductionWorkspaceSchema(client);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('scoped.production.schema',770621))",
    );
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_scoped_production_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) await verifyGrantSchema(client);
    else {
      await client.query(migration());
      await client.query(
        "INSERT INTO servinexa_scoped_production_metadata VALUES(true,$1)",
        [schemaDigest()],
      );
    }
    for (const extension of extensions()) {
      if (extension.table === "servinexa_managed_connection_reads_metadata") {
        await provisionManagedConnectionReads(client);
        continue;
      }
      const marker = (
        await client.query("SELECT to_regclass($1) marker", [extension.table])
      ).rows[0].marker;
      if (!marker) {
        await client.query(extension.source);
        await client.query(`INSERT INTO ${extension.table} VALUES(true,$1)`, [
          schemaDigest(extension.source),
        ]);
      }
    }
    await provisionProductionWorkspaceIndexes(client);
    await provisionMetaWorkflowInputAuthority(client);
    await verifyScopedProductionGrantSchema(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw productionTransactionError(error);
  } finally {
    client.release();
  }
}

class PostgresGrantTransaction implements ScopedGrantTransaction {
  constructor(
    readonly authority: PoolClient,
    private readonly tenant: string | null,
  ) {}
  private scope(tenant: string) {
    if (tenant !== this.tenant) throw new ControlRejected(403, "FORBIDDEN");
  }
  async globalRule(
    profileId: string,
    market: ProductionMarketScope,
  ): Promise<ProductionGlobalStandingRule | null> {
    await this.authority.query(
      "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,770623))",
      [globalRuleKey(profileId, market)],
    );
    return (
      (
        await this.authority.query(
          `SELECT document FROM servinexa_production_global_standing_rules
       WHERE market_profile_id=$1 AND market_key=$2 FOR SHARE`,
          [profileId, digest(market)],
        )
      ).rows[0]?.document ?? null
    );
  }
  async saveGlobalRule(
    rule: ProductionGlobalStandingRule,
    expectedRevision: number,
  ) {
    if (this.tenant !== null)
      throw new ControlRejected(403, "GLOBAL_RULE_AUTHORITY_REQUIRED");
    const values = [
      rule.market_profile_id,
      digest(rule.market),
      rule.revision,
      JSON.stringify(rule),
    ];
    const result =
      expectedRevision === 0
        ? await this.authority.query(
            "INSERT INTO servinexa_production_global_standing_rules VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            values,
          )
        : await this.authority.query(
            `UPDATE servinexa_production_global_standing_rules SET revision=$3,document=$4
         WHERE market_profile_id=$1 AND market_key=$2 AND revision=$5`,
            [...values, expectedRevision],
          );
    if (result.rowCount !== 1)
      throw new ControlRejected(409, "GLOBAL_STANDING_RULE_CONFLICT");
    await this.authority.query(
      "INSERT INTO servinexa_production_global_standing_rule_events VALUES($1,$2,$3,$4)",
      values,
    );
  }
  async suspension(
    tenant: string,
  ): Promise<ProductionWorkspaceSuspension | null> {
    this.scope(tenant);
    return (
      (
        await this.authority.query(
          "SELECT document FROM servinexa_production_workspace_suspensions WHERE tenant_id=$1 FOR SHARE",
          [tenant],
        )
      ).rows[0]?.document ?? null
    );
  }
  async saveSuspension(
    suspension: ProductionWorkspaceSuspension,
    expectedRevision: number,
  ) {
    this.scope(suspension.tenant_id);
    const values = [
      suspension.tenant_id,
      suspension.revision,
      suspension.state,
      JSON.stringify(suspension),
    ];
    const result =
      expectedRevision === 0
        ? await this.authority.query(
            "INSERT INTO servinexa_production_workspace_suspensions VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            values,
          )
        : await this.authority.query(
            `UPDATE servinexa_production_workspace_suspensions SET revision=$2,state=$3,document=$4
         WHERE tenant_id=$1 AND revision=$5`,
            [...values, expectedRevision],
          );
    if (result.rowCount !== 1)
      throw new ControlRejected(409, "WORKSPACE_SUSPENSION_CONFLICT");
    await this.authority.query(
      "INSERT INTO servinexa_production_workspace_suspension_events VALUES($1,$2,$3)",
      [suspension.tenant_id, suspension.revision, JSON.stringify(suspension)],
    );
  }
  async grant(
    target: ScopedProductionTarget,
  ): Promise<ScopedProductionGrant | null> {
    this.scope(target.tenant_id);
    const rows = (
      await this.authority.query(
        `SELECT document FROM servinexa_production_scoped_grants
       WHERE tenant_id=$1 AND application_id=$2 AND binding_id=$3 AND publication_id=$4 FOR SHARE`,
        key(target),
      )
    ).rows;
    return rows[0]?.document ?? null;
  }
  async saveGrant(grant: ScopedProductionGrant, expectedRevision: number) {
    this.scope(grant.tenant_id);
    const values = [
      ...key(grant),
      grant.revision,
      grant.state,
      grant.expires_at,
      JSON.stringify(grant),
    ];
    const result =
      expectedRevision === 0
        ? await this.authority.query(
            `INSERT INTO servinexa_production_scoped_grants
         (tenant_id,application_id,binding_id,publication_id,revision,state,expires_at,document)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
            values,
          )
        : await this.authority.query(
            `UPDATE servinexa_production_scoped_grants SET revision=$5,state=$6,expires_at=$7,document=$8
         WHERE tenant_id=$1 AND application_id=$2 AND binding_id=$3 AND publication_id=$4 AND revision=$9`,
            [...values, expectedRevision],
          );
    if (result.rowCount !== 1) conflict();
  }
  async rule(
    tenant: string,
    market: ProductionMarketScope,
  ): Promise<ProductionStandingRule | null> {
    this.scope(tenant);
    const rows = (
      await this.authority.query(
        "SELECT document FROM servinexa_production_standing_rules WHERE tenant_id=$1 AND market_key=$2 FOR SHARE",
        [tenant, digest(market)],
      )
    ).rows;
    return rows[0]?.document ?? null;
  }
  async saveRule(rule: ProductionStandingRule, expectedRevision: number) {
    this.scope(rule.tenant_id);
    const values = [
      rule.tenant_id,
      digest(rule.market),
      rule.revision,
      JSON.stringify(rule),
    ];
    const result =
      expectedRevision === 0
        ? await this.authority.query(
            "INSERT INTO servinexa_production_standing_rules VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            values,
          )
        : await this.authority.query(
            `UPDATE servinexa_production_standing_rules SET revision=$3,document=$4
         WHERE tenant_id=$1 AND market_key=$2 AND revision=$5`,
            [...values, expectedRevision],
          );
    if (result.rowCount !== 1) conflict();
    await this.authority.query(
      "INSERT INTO servinexa_production_standing_rule_events VALUES($1,$2,$3,$4)",
      values,
    );
  }
  async request(
    tenant: string,
    id: string,
  ): Promise<{ digest: string; decision: ProductionGrantDecision } | null> {
    this.scope(tenant);
    const row = (
      await this.authority.query(
        `SELECT q.request_digest digest,d.document decision FROM servinexa_production_activation_requests q
       JOIN servinexa_production_activation_decisions d USING(tenant_id,request_id)
       WHERE q.tenant_id=$1 AND q.request_id=$2`,
        [tenant, id],
      )
    ).rows[0];
    return row ?? null;
  }
  async appendDecision(
    requestDigest: string,
    decision: ProductionGrantDecision,
  ) {
    this.scope(decision.target.tenant_id);
    await this.authority.query(
      `INSERT INTO servinexa_production_activation_requests
       (tenant_id,request_id,request_digest,actor_id,application_id,binding_id,publication_id,operation,requested_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        decision.target.tenant_id,
        decision.request_id,
        requestDigest,
        decision.actor_id,
        decision.target.application_id,
        decision.target.binding_id,
        decision.target.publication_id,
        decision.operation,
        decision.decided_at,
      ],
    );
    await this.authority.query(
      "INSERT INTO servinexa_production_activation_decisions VALUES($1,$2,$3,$4)",
      [
        decision.id,
        decision.target.tenant_id,
        decision.request_id,
        JSON.stringify(decision),
      ],
    );
  }
  async list(
    tenant: string,
    application: string,
    limit: number,
    cursor?: GrantCursor,
  ): Promise<ScopedProductionGrant[]> {
    this.scope(tenant);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 101)
      throw new ControlRejected(422, "INVALID_PRODUCTION_PAGE");
    const result = await this.authority.query(
      `SELECT document FROM servinexa_production_scoped_grants WHERE tenant_id=$1 AND application_id=$2
       ${cursor ? "AND (binding_id,publication_id)>($4,$5)" : ""}
       ORDER BY binding_id,publication_id LIMIT $3`,
      [
        tenant,
        application,
        limit,
        ...(cursor ? [cursor.binding_id, cursor.publication_id] : []),
      ],
    );
    return result.rows.map((row) => row.document);
  }
}

export class PostgresScopedProductionGrantRepository implements ScopedProductionGrantRepository {
  constructor(private readonly pool: Pool) {}
  async globalTransaction<T>(
    profileId: string,
    market: ProductionMarketScope,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '10s'",
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770623))",
        [globalRuleKey(profileId, market)],
      );
      const result = await work(new PostgresGrantTransaction(client, null));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw productionTransactionError(error);
    } finally {
      client.release();
    }
  }
  async transaction<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.run(tenant, work, false);
  }
  async guard<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.run(tenant, work, true);
  }
  private async run<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
    shared: boolean,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        shared
          ? "SET LOCAL lock_timeout = '3s'; SET LOCAL statement_timeout = '10s'"
          : "SET LOCAL lock_timeout = '8s'; SET LOCAL statement_timeout = '10s'",
      );
      // Serializes exact writes, request deduplication and standing-rule revision checks.
      // No workspace document/publication collection is loaded.
      await client.query(
        shared
          ? "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,770622))"
          : "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))",
        [`scoped.production:${tenant}`],
      );
      const result = await work(new PostgresGrantTransaction(client, tenant));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw productionTransactionError(error);
    } finally {
      client.release();
    }
  }
}

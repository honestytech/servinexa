import { sql, type SQL } from "drizzle-orm";

interface Executor {
  execute(statement: SQL): Promise<{ rows: Record<string, unknown>[] }>;
}
export interface SandboxCounter {
  applications: number;
  storage_bytes: number;
  day_started_at: number;
  preview_starts: number;
  minute_started_at: number;
  preview_requests: number;
}

const decode = (row: Record<string, unknown>): SandboxCounter => {
  const result: SandboxCounter = {
    applications: Number(row.applications),
    storage_bytes: Number(row.storage_bytes),
    day_started_at: Number(row.day_started_at),
    preview_starts: Number(row.preview_starts),
    minute_started_at: Number(row.minute_started_at),
    preview_requests: Number(row.preview_requests),
  };
  if (
    Object.values(result).some(
      (value) => !Number.isSafeInteger(value) || value < 0,
    )
  )
    throw new Error("Invalid Sandbox usage counter");
  return result;
};

export async function lockSandboxCounter(
  tx: Executor,
  tenant: string,
  clock: () => number,
): Promise<SandboxCounter> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${"servinexa.sandbox." + tenant},0))`,
  );
  const now = clock();
  const current = (
    await tx.execute(
      sql`SELECT * FROM studio_sandbox_usage WHERE tenant_id=${tenant} FOR UPDATE`,
    )
  ).rows[0];
  const day = Math.floor(now / 86400) * 86400;
  const minute = Math.floor(now / 60) * 60;
  if (current) {
    const counter = decode(current);
    if (day > counter.day_started_at) {
      counter.day_started_at = day;
      counter.preview_starts = 0;
    }
    if (minute > counter.minute_started_at) {
      counter.minute_started_at = minute;
      counter.preview_requests = 0;
    }
    return counter;
  }
  const initialized = (
    await tx.execute(sql`
      WITH apps AS (
        SELECT id,document FROM studio_applications
        WHERE tenant_id=${tenant} AND document::jsonb->>'environment'='sandbox'
      ), records AS (
        SELECT id AS application_id,document FROM apps
        UNION ALL SELECT d.application_id,d.document FROM studio_drafts d JOIN apps a ON a.id=d.application_id
        UNION ALL SELECT v.application_id,v.document FROM studio_versions v JOIN apps a ON a.id=v.application_id
        UNION ALL SELECT i.application_id,i.document FROM connect_integrations i JOIN apps a ON a.id=i.application_id
        UNION ALL SELECT b.application_id,b.document FROM connect_bindings b JOIN apps a ON a.id=b.application_id
        UNION ALL SELECT s.application_id,s.document FROM studio_simulations s JOIN apps a ON a.id=s.application_id
        UNION ALL SELECT u.application_id,u.document FROM studio_audit u JOIN apps a ON a.id=u.application_id
      ), events AS (
        SELECT u.document::jsonb->>'action' AS action,
          (u.document::jsonb->>'created_at')::numeric AS happened
        FROM studio_audit u JOIN apps a ON a.id=u.application_id
        WHERE u.document::jsonb->>'action' IN ('simulation.created','simulation.requested')
      )
      INSERT INTO studio_sandbox_usage
        (tenant_id,applications,storage_bytes,day_started_at,preview_starts,minute_started_at,preview_requests)
      SELECT ${tenant},(SELECT count(*) FROM apps),
        (SELECT coalesce(sum(octet_length(document)),0) FROM records),
        ${day},(SELECT count(*) FROM events WHERE action='simulation.created' AND happened>=${day} AND happened<${day + 86400}),
        ${minute},(SELECT count(*) FROM events WHERE happened>=${minute} AND happened<${minute + 60})
      RETURNING *
    `)
  ).rows[0];
  if (!initialized) throw new Error("Sandbox usage initialization failed");
  return decode(initialized);
}

export async function saveSandboxCounter(
  tx: Executor,
  tenant: string,
  counter: SandboxCounter,
) {
  await tx.execute(sql`
    UPDATE studio_sandbox_usage SET applications=${counter.applications},
      storage_bytes=${counter.storage_bytes},day_started_at=${counter.day_started_at},
      preview_starts=${counter.preview_starts},minute_started_at=${counter.minute_started_at},
      preview_requests=${counter.preview_requests} WHERE tenant_id=${tenant}
  `);
}

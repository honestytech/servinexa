import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import type { CommercialOffer } from "@servinexa/contracts";
import type { ProductionConfig } from "../../apps/api/src/config/production.js";
import type { ApprovedCommercialPolicy } from "../../apps/api/src/application/commercial-policy.js";
import { commercialPolicyConfiguration } from "../../apps/api/dist/config/commercial-policy.js";
import { commercialBrowserInvoiceBasis } from "../http/billing-invoice-fixture.ts";

function syntheticBrowserPolicies() {
  const now = Math.floor(Date.now() / 1000);
  const approval = {
    status: "approved" as const,
    approval_ref: "synthetic-owned-browser-approval",
    approved_at: now - 3600,
    expires_at: now + 86400,
  };
  const scope = {
    country: "CD",
    sector: "synthetic-sector",
    channel: "web_chat",
    provider: "none",
    runtime_placement: "managed_gcp" as const,
    processing_region: "synthetic-region",
  };
  const commercial: ApprovedCommercialPolicy = {
    ...approval,
    version: "synthetic-owned-commercial-browser-v1",
    markets: [{ ...scope, ...approval }],
    qualifications: ["desktop", "mobile"].map((project) => ({
      ...approval,
      approval_ref: `synthetic-owned-commercial-${project}`,
      tenant_id: "default",
      profile: {
        revision: 1,
        legal_name: `Synthetic commercial ${project}`,
        billing_address: "Synthetic owned fixture address",
        jurisdiction: "Synthetic configurable jurisdiction",
        currency: "JPY",
        minor_unit_exponent: 0,
        tax_treatment:
          "Synthetic explicit treatment; not an actual tax assessment",
        payment_terms: "Synthetic negotiated invoice-first terms",
        runtime_placement: "managed_gcp",
        contract_refs: ["synthetic-commercial-agreement-v1"],
      },
      scope: [scope],
      consent_ref: "synthetic-browser-consent",
      opt_out_ref: "synthetic-browser-opt-out",
      residency_ref: "synthetic-browser-residency",
      retention_ref: "synthetic-browser-retention",
      provider_asset_ownership: "not_applicable",
      provider_asset_ref: "synthetic-browser-no-provider",
      export_ref: "synthetic-browser-export",
      offboarding_ref: "synthetic-browser-offboarding",
    })),
  };
  const basis = commercialBrowserInvoiceBasis();
  return commercialPolicyConfiguration({
    schema_version: 1,
    commercial,
    invoice: {
      ...approval,
      version: "synthetic-owned-financial-browser-v1",
      sellers: [basis.seller],
      buyer_jurisdictions: [basis.buyer.jurisdiction],
      currencies: [{ currency: "JPY", minor_unit_exponent: 0 }],
      fx_sources: [basis.fx.source_ref],
      assessments: [{ ...approval, tenant_id: "default", basis }],
    },
  });
}

// Raw, source-hashed fixture DDL is deliberately separate from production provisioning.
export async function provisionCommercialBrowser(
  pool: Pool,
): Promise<
  Required<
    Pick<
      ProductionConfig,
      "billing" | "commercialOnboarding" | "commercialPolicies"
    >
  >
> {
  const client = await pool.connect();
  try {
    const target = (
      await client.query(
        "SELECT current_database() AS database,current_user AS role,current_schema() AS schema,host(inet_server_addr()) AS host,current_setting('server_version') AS version",
      )
    ).rows[0];
    if (
      target.database !== "servinexa_phase2" ||
      target.role !== "servinexa_fixture" ||
      target.host !== "127.0.0.1" ||
      !/^test_[a-z0-9_]{1,58}$/.test(target.schema as string)
    )
      throw new Error(
        "Owned loopback commercial fixture schema required: " +
          JSON.stringify({
            database_matches: target.database === "servinexa_phase2",
            role_matches: target.role === "servinexa_fixture",
            loopback_matches: target.host === "127.0.0.1",
            schema_matches: /^test_[a-z0-9_]{1,58}$/.test(
              target.schema as string,
            ),
          }),
      );
    console.info(
      "Owned loopback commercial fixture PostgreSQL",
      target.version,
    );
    const source = (migration: string) =>
      readFileSync(`apps/api/migrations/${migration}.sql`, "utf8");
    const digest = (migration: string) =>
      createHash("sha256").update(source(migration)).digest("hex");
    await client.query("BEGIN");
    for (const migration of [
      "billing/0001_invoice_ledger",
      "billing/0002_period_indexes",
      "billing/0003_runtime_usage",
      "billing/0004_invoice_snapshots",
      "billing/0005_commercial_reconciliation",
      "commercial/0001_workspace_commercial",
    ])
      await client.query(source(migration));
    await client.query(
      "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
    );
    await client.query(
      "INSERT INTO servinexa_billing_metadata VALUES(true,$1)",
      [digest("billing/0001_invoice_ledger")],
    );
    await client.query(
      "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
    );
    for (const version of [
      "0002_period_indexes",
      "0003_runtime_usage",
      "0004_invoice_snapshots",
      "0005_commercial_reconciliation",
    ])
      await client.query(
        "INSERT INTO servinexa_billing_migrations VALUES($1,$2)",
        [version, digest("billing/" + version)],
      );
    for (const table of [
      "servinexa_billing_metadata",
      "servinexa_billing_migrations",
    ])
      await client.query(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    await client.query(
      "CREATE TABLE servinexa_commercial_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
    );
    await client.query(
      "INSERT INTO servinexa_commercial_metadata VALUES(true,$1)",
      [digest("commercial/0001_workspace_commercial")],
    );
    await client.query(`CREATE TRIGGER servinexa_commercial_metadata_immutable
      BEFORE UPDATE OR DELETE ON servinexa_commercial_metadata
      FOR EACH ROW EXECUTE FUNCTION servinexa_commercial_immutable()`);
    await client.query("COMMIT");
    return {
      billing: { enforceProductionAdmission: true },
      commercialOnboarding: true,
      commercialPolicies: syntheticBrowserPolicies(),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function assertCommercialBrowserEvidence(pool: Pool) {
  const commercial = await pool.query<{ kind: string; document: string }>(
    "SELECT kind,document FROM servinexa_commercial_records WHERE customer_id='default' ORDER BY sequence",
  );
  if (!commercial.rowCount) return { exercised: false as const };
  const billing = await pool.query<{ kind: string; document: string }>(
    "SELECT kind,document FROM servinexa_billing_records WHERE customer_id='default' ORDER BY sequence",
  );
  const count = (rows: { kind: string }[], kind: string) =>
    rows.filter((row) => row.kind === kind).length;
  const offered = commercial.rows.find((row) => row.kind === "offer");
  const offer = offered
    ? (JSON.parse(offered.document) as { data: { offer: CommercialOffer } })
        .data.offer
    : undefined;
  const qualification = offer?.eligibility_approval;
  const scope = qualification?.scope[0];
  const completions = commercial.rows
    .filter((row) => row.kind === "completion")
    .map(
      (row) =>
        JSON.parse(row.document) as {
          data: { phase: string; state: string; period: { id: string } };
        },
    );
  const audit = commercial.rows
    .filter((row) => row.kind === "audit")
    .map((row) => row.document)
    .join("\n");
  const profiles = commercial.rows
    .filter((row) => row.kind === "profile")
    .map((row) => row.document)
    .join("\n");
  const entitlements = billing.rows
    .filter((row) => row.kind === "entitlement")
    .map(
      (row) =>
        JSON.parse(row.document) as {
          data: { state: string; period: { id: string } };
        },
    );
  const head = (
    await pool.query<{ document: string }>(
      "SELECT document FROM servinexa_commercial_heads WHERE customer_id='default'",
    )
  ).rows[0];
  if (
    count(commercial.rows, "offer") !== 1 ||
    qualification?.policy_version !== "synthetic-owned-commercial-browser-v1" ||
    ![
      "synthetic-owned-commercial-desktop",
      "synthetic-owned-commercial-mobile",
    ].includes(qualification.qualification_ref) ||
    qualification.scope.length !== 1 ||
    scope?.country !== "CD" ||
    scope.sector !== "synthetic-sector" ||
    scope.channel !== "web_chat" ||
    scope.provider !== "none" ||
    scope.runtime_placement !== "managed_gcp" ||
    scope.processing_region !== "synthetic-region" ||
    qualification.requirements.provider_asset_ownership !== "not_applicable" ||
    count(commercial.rows, "acceptance") !== 1 ||
    completions.length !== 2 ||
    completions.some((row) => row.data.phase !== "completed") ||
    completions[0]?.data.state !== "active" ||
    completions[1]?.data.state !== "suspended" ||
    completions[0].data.period.id !== completions[1].data.period.id ||
    count(billing.rows, "plan") !== 2 ||
    count(billing.rows, "period") !== 2 ||
    entitlements.length !== 3 ||
    entitlements[2]?.data.state !== "suspended" ||
    entitlements
      .slice(1)
      .some((row) => row.data.period.id !== completions[0]!.data.period.id) ||
    entitlements[0]?.data.period.id !== "synthetic-financial-period" ||
    entitlements[0]?.data.state !== "suspended" ||
    count(billing.rows, "invoice") !== 1 ||
    count(billing.rows, "invoice_issue") !== 1 ||
    count(billing.rows, "payment") !== 1 ||
    count(billing.rows, "payment_allocation") !== 2 ||
    count(billing.rows, "allocation_reversal") !== 1 ||
    count(billing.rows, "credit_note") !== 1 ||
    count(billing.rows, "payment_refund") !== 1 ||
    count(billing.rows, "billing_reconciliation") !== 3 ||
    !profiles.includes("Synthetic server-only commercial business metadata") ||
    audit.includes("server-only") ||
    !head ||
    JSON.parse(head.document).pending_id !== null
  )
    throw new Error("Persisted commercial browser evidence did not reconcile");
  return {
    exercised: true as const,
    immutable_offers: 1,
    exact_acceptances: 1,
    completed_operations: 2,
    immutable_plans: 2,
    billing_periods: 2,
    entitlement_changes: 3,
    final_state: "suspended" as const,
    private_metadata_retained: true,
    audit_private_metadata_absent: true,
    invoices_created: 1,
    issued_invoices: 1,
    reconciled_refunds: 1,
    pending_operations: 0,
  };
}

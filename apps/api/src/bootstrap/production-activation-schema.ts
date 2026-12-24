import type { Pool } from "pg";
import type { ProductionConfig } from "../config/production.js";
import { verifyScopedProductionGrantSchema } from "../infrastructure/scoped-production-grants.js";
import { verifyProductionMarketSchema } from "../infrastructure/production-market-repository.js";
import { verifyManagedMetaSchema } from "../infrastructure/managed-meta-registry.js";
import { verifyManagedMetaCommerceSchema } from "../infrastructure/managed-meta-commerce.js";
import { verifyMetaOnboardingSchema } from "../infrastructure/meta-onboarding.js";

export async function verifyProductionActivationSchemas(pool: Pick<Pool, "query">, config: ProductionConfig) {
  if (config.scopedActivation) {
    await verifyScopedProductionGrantSchema(pool);
    await verifyProductionMarketSchema(pool, config.executionKey);
  } else {
    const marker = (await pool.query(
      "SELECT to_regclass('servinexa_production_scoped_grants') grants",
    )).rows[0].grants;
    if (marker && (await pool.query(
      "SELECT 1 FROM servinexa_production_scoped_grants LIMIT 1",
    )).rows.length) throw new Error("Persisted scoped authority cannot be bypassed by disabling its feature flag");
    const suspension = (await pool.query(
      "SELECT to_regclass('servinexa_production_workspace_suspensions') suspensions",
    )).rows[0].suspensions;
    if (suspension && (await pool.query(
      "SELECT 1 FROM servinexa_production_workspace_suspensions WHERE state='suspended' LIMIT 1",
    )).rows.length) throw new Error("A suspended workspace requires its scoped authority gate");
  }
  if (config.managedMeta) {
    await verifyManagedMetaSchema(pool, config.executionKey);
    await verifyManagedMetaCommerceSchema(pool, config.executionKey);
  }
  if (config.metaOnboarding) await verifyMetaOnboardingSchema(pool, config.executionKey);
}

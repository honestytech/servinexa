import { integer, pgTable, text, varchar } from "drizzle-orm/pg-core";
import { customers } from "./schema.js";

export const studioApplications = pgTable("studio_applications", {
  id: varchar("id", { length: 32 }).primaryKey(),
  tenant_id: varchar("tenant_id", { length: 64 })
    .notNull()
    .references(() => customers.id),
  document: text("document").notNull(),
});
const columns = () => ({
  id: varchar("id", { length: 32 }).primaryKey(),
  application_id: varchar("application_id", { length: 32 })
    .notNull()
    .references(() => studioApplications.id),
  document: text("document").notNull(),
});
export const studioDrafts = pgTable("studio_drafts", columns());
export const studioVersions = pgTable("studio_versions", {
  ...columns(),
  version: integer("version").notNull(),
  draft_id: varchar("draft_id", { length: 32 })
    .notNull()
    .references(() => studioDrafts.id),
});
export const connectIntegrations = pgTable("connect_integrations", columns());
export const mockContracts = pgTable("connect_mock_contracts", {
  application_id: varchar("application_id", {length: 32}).notNull(),
  integration_id: varchar("integration_id", {length: 32}).primaryKey(),
  capability_digest: varchar("capability_digest", {length: 64}).notNull(),
  revision: integer("revision").notNull(),
});
export const capabilityContracts = pgTable("studio_capability_contracts", {
  application_id: varchar("application_id", {length: 32}).notNull(),
  source_kind: text("source_kind").notNull(),
  source_id: varchar("source_id", {length: 32}).notNull(),
  capability_id: varchar("capability_id", {length: 128}).notNull(),
  contract_version: varchar("contract_version", {length: 64}).notNull(),
  capability_digest: varchar("capability_digest", {length: 64}).notNull(),
  capability: text("capability").notNull(),
  revision: integer("revision").notNull(),
});
export const connectBindings = pgTable("connect_bindings", {
  ...columns(),
  tenant_id: varchar("tenant_id", { length: 64 }),
  service_key: varchar("service_key", { length: 16 }),
  version_id: varchar("version_id", { length: 32 }),
});
export const studioSimulations = pgTable("studio_simulations", columns());
export const studioAudit = pgTable("studio_audit", columns());

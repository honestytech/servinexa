-- Explicit optional provisioning only. These records never enter the billing ledger.
CREATE TABLE servinexa_hybrid_usage_events (
  deployment text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  runtime_id text NOT NULL,
  environment text NOT NULL CHECK(environment IN ('sandbox','production')),
  event_id text NOT NULL,
  execution_id text NOT NULL,
  event_digest text NOT NULL CHECK(event_digest ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY(deployment, tenant_id, application_id, runtime_id, environment, event_id),
  UNIQUE(deployment, tenant_id, application_id, runtime_id, environment, execution_id)
);
CREATE TABLE servinexa_hybrid_usage_receipts (
  deployment text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  runtime_id text NOT NULL,
  environment text NOT NULL CHECK(environment IN ('sandbox','production')),
  binding_id text NOT NULL,
  export_digest text NOT NULL CHECK(export_digest ~ '^[a-f0-9]{64}$'),
  document text NOT NULL,
  PRIMARY KEY(deployment, tenant_id, application_id, runtime_id, environment, export_digest)
);
CREATE TRIGGER servinexa_hybrid_usage_events_immutable
  BEFORE UPDATE OR DELETE ON servinexa_hybrid_usage_events
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_hybrid_usage_receipts_immutable
  BEFORE UPDATE OR DELETE ON servinexa_hybrid_usage_receipts
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

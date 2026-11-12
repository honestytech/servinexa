CREATE TABLE servinexa_hybrid_settlement_events (
  deployment text NOT NULL,
  tenant_id text NOT NULL REFERENCES customers(id),
  application_id text NOT NULL,
  runtime_id text NOT NULL,
  event_id text NOT NULL,
  execution_id text NOT NULL,
  event_digest text NOT NULL CHECK(event_digest ~ '^[a-f0-9]{64}$'),
  billing_kind text NOT NULL DEFAULT 'usage' CHECK(billing_kind='usage'),
  billing_id text NOT NULL,
  document text NOT NULL,
  PRIMARY KEY(deployment,tenant_id,application_id,runtime_id,event_id),
  UNIQUE(deployment,tenant_id,application_id,runtime_id,execution_id),
  FOREIGN KEY(tenant_id,billing_kind,billing_id)
    REFERENCES servinexa_billing_records(customer_id,kind,id)
);
CREATE TABLE servinexa_hybrid_settlement_receipts (
  deployment text NOT NULL,
  tenant_id text NOT NULL REFERENCES customers(id),
  application_id text NOT NULL,
  runtime_id text NOT NULL,
  export_digest text NOT NULL CHECK(export_digest ~ '^[a-f0-9]{64}$'),
  document text NOT NULL,
  PRIMARY KEY(deployment,tenant_id,application_id,runtime_id,export_digest)
);
CREATE TRIGGER servinexa_hybrid_settlement_events_immutable BEFORE UPDATE OR DELETE
  ON servinexa_hybrid_settlement_events FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_hybrid_settlement_receipts_immutable BEFORE UPDATE OR DELETE
  ON servinexa_hybrid_settlement_receipts FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

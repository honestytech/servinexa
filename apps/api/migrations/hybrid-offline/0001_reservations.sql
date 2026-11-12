ALTER TABLE servinexa_billing_usage_totals ADD COLUMN reserved_quantity numeric(30,0) NOT NULL DEFAULT 0 CHECK(reserved_quantity >= 0);
CREATE TABLE servinexa_hybrid_offline_reservations(
  tenant_id text NOT NULL,
  id text NOT NULL,
  request_digest text NOT NULL,
  document text NOT NULL,
  public_key text NOT NULL,
  entitlement text NOT NULL,
  quarantined boolean NOT NULL DEFAULT false,
  PRIMARY KEY(tenant_id,id)
);
CREATE TABLE servinexa_hybrid_offline_receipts(
  tenant_id text NOT NULL,
  reservation_id text NOT NULL,
  slot integer NOT NULL,
  event_digest text NOT NULL,
  document text NOT NULL,
  PRIMARY KEY(tenant_id,reservation_id,slot)
);
CREATE TABLE servinexa_hybrid_offline_conflicts(
  tenant_id text NOT NULL,
  reservation_id text NOT NULL,
  conflict_digest text NOT NULL,
  document text NOT NULL,
  PRIMARY KEY(tenant_id,reservation_id,conflict_digest)
);
CREATE TABLE servinexa_hybrid_offline_acks(
  tenant_id text NOT NULL,
  export_digest text NOT NULL,
  document text NOT NULL,
  PRIMARY KEY(tenant_id,export_digest)
);
CREATE TRIGGER servinexa_hybrid_offline_receipts_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_offline_receipts FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_hybrid_offline_conflicts_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_offline_conflicts FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_hybrid_offline_acks_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_offline_acks FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_hybrid_offline_grants_immutable BEFORE UPDATE OF tenant_id,id,request_digest,document,public_key,entitlement OR DELETE ON servinexa_hybrid_offline_reservations FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

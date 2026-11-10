-- Local-only explicit extension; existing Python sessions/journal are untouched.
ALTER TABLE studio_versions ADD CONSTRAINT studio_versions_app_id UNIQUE(application_id, id);
ALTER TABLE connect_bindings ADD COLUMN tenant_id varchar(64) REFERENCES customers(id);
ALTER TABLE connect_bindings ADD COLUMN service_key varchar(16);
ALTER TABLE connect_bindings ADD COLUMN version_id varchar(32);
ALTER TABLE connect_bindings ADD CONSTRAINT connect_binding_version
  FOREIGN KEY(application_id, version_id) REFERENCES studio_versions(application_id, id);
CREATE UNIQUE INDEX connect_binding_code ON connect_bindings(tenant_id, service_key)
  WHERE service_key IS NOT NULL;

CREATE TABLE connect_ussd_sessions (
  id varchar(32) PRIMARY KEY,
  binding_id varchar(32) NOT NULL REFERENCES connect_bindings(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  document text NOT NULL
);
CREATE TABLE channel_usage_receipts (
  session_id varchar(32) NOT NULL REFERENCES connect_ussd_sessions(id),
  sequence integer NOT NULL CHECK(sequence >= 0),
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  created_at double precision NOT NULL,
  response_characters integer NOT NULL CHECK(response_characters BETWEEN 0 AND 4096),
  PRIMARY KEY(session_id, sequence)
);
CREATE INDEX channel_usage_tenant ON channel_usage_receipts(tenant_id, application_id);
CREATE TRIGGER channel_usage_immutable BEFORE UPDATE OR DELETE ON channel_usage_receipts
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

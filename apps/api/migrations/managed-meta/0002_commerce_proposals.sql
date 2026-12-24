CREATE TABLE servinexa_managed_meta_commerce_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  key_digest text NOT NULL CHECK (key_digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER managed_meta_commerce_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_managed_meta_commerce_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_managed_meta_commerce_history (
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL CHECK (jsonb_typeof(document)='object' AND octet_length(document::text) <= 8192),
  PRIMARY KEY (app_slot,tenant_id,application_id,connection_id,revision),
  FOREIGN KEY (tenant_id,application_id,connection_id)
    REFERENCES servinexa_provider_connections(tenant_id,application_id,id)
);
CREATE TRIGGER managed_meta_commerce_history_immutable BEFORE UPDATE OR DELETE
  ON servinexa_managed_meta_commerce_history FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_managed_meta_commerce_heads (
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  PRIMARY KEY (app_slot,tenant_id,application_id,connection_id),
  FOREIGN KEY (app_slot,tenant_id,application_id,connection_id,revision)
    REFERENCES servinexa_managed_meta_commerce_history(app_slot,tenant_id,application_id,connection_id,revision)
);

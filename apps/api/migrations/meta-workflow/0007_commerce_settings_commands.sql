CREATE TABLE servinexa_meta_settings_commands_metadata (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_settings_commands_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_settings_commands_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_meta_settings_commands (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  operation_id text NOT NULL,
  payload text NOT NULL CHECK (octet_length(payload) <= 32768),
  PRIMARY KEY (tenant_id,application_id,connection_id,operation_id),
  FOREIGN KEY (tenant_id,application_id,connection_id,operation_id)
    REFERENCES servinexa_meta_settings_operations(tenant_id,application_id,connection_id,operation_id)
);
CREATE TRIGGER servinexa_meta_settings_commands_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_settings_commands FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE INDEX servinexa_meta_settings_history ON servinexa_meta_settings_operations
  (tenant_id,application_id,connection_id,created_at DESC,operation_id DESC);

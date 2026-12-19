CREATE TABLE servinexa_meta_number_transfer_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  key_digest text NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_number_transfer_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_number_transfer_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

-- Base ownership and all historical records remain in their original scopes.
CREATE TABLE servinexa_meta_number_transfers (
  phone_number_id varchar(32) PRIMARY KEY,
  app_id varchar(32) NOT NULL,
  waba_id varchar(32) NOT NULL,
  app_slot varchar(64) NOT NULL,
  tenant_id text NOT NULL,
  source_application_id text NOT NULL,
  source_connection_id text NOT NULL,
  destination_application_id text NOT NULL,
  destination_connection_id text NOT NULL,
  manifest jsonb NOT NULL,
  manifest_digest text NOT NULL UNIQUE CHECK(manifest_digest ~ '^[a-f0-9]{64}$'),
  fenced_provider_digest text NOT NULL CHECK(fenced_provider_digest ~ '^[a-f0-9]{64}$'),
  transferred_at double precision NOT NULL CHECK(transferred_at >= 0 AND transferred_at < 'Infinity'::double precision),
  carried_events integer NOT NULL CHECK(carried_events BETWEEN 0 AND 10000),
  carried_bytes bigint NOT NULL CHECK(carried_bytes BETWEEN 0 AND 67108864),
  FOREIGN KEY(tenant_id,source_application_id,source_connection_id)
    REFERENCES servinexa_provider_connections(tenant_id,application_id,id),
  FOREIGN KEY(tenant_id,destination_application_id,destination_connection_id)
    REFERENCES servinexa_provider_connections(tenant_id,application_id,id),
  CHECK(source_application_id <> destination_application_id OR source_connection_id <> destination_connection_id)
);
CREATE INDEX servinexa_meta_number_transfer_source ON servinexa_meta_number_transfers
  (tenant_id,source_application_id,source_connection_id);
CREATE INDEX servinexa_meta_number_transfer_destination ON servinexa_meta_number_transfers
  (tenant_id,destination_application_id,destination_connection_id);
CREATE TRIGGER servinexa_meta_number_transfers_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_number_transfers
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

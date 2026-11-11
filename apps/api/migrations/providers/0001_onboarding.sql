CREATE TABLE servinexa_provider_connections (
  tenant_id text NOT NULL,
  application_id text NOT NULL REFERENCES studio_applications(id),
  id text NOT NULL,
  document jsonb NOT NULL,
  PRIMARY KEY (tenant_id, application_id, id)
);
CREATE TABLE servinexa_provider_credentials (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  slot text NOT NULL,
  ciphertext bytea NOT NULL,
  PRIMARY KEY (tenant_id, application_id, connection_id, slot),
  FOREIGN KEY (tenant_id, application_id, connection_id)
    REFERENCES servinexa_provider_connections(tenant_id, application_id, id)
);
CREATE TABLE servinexa_provider_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  revision integer NOT NULL,
  actor_id text NOT NULL,
  changed_at double precision NOT NULL,
  action text NOT NULL,
  UNIQUE (tenant_id, application_id, connection_id, revision)
);
CREATE TRIGGER servinexa_provider_events_immutable
  BEFORE UPDATE OR DELETE ON servinexa_provider_events
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

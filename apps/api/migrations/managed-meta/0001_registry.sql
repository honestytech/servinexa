CREATE TABLE servinexa_managed_meta_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  key_digest text NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER managed_meta_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_managed_meta_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_managed_meta_routes (
  app_slot text NOT NULL,
  app_id text NOT NULL,
  waba_id text NOT NULL,
  phone_number_id text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('active', 'disabled')),
  revision integer NOT NULL CHECK (revision > 0),
  changed_at double precision NOT NULL CHECK(changed_at >= 0 AND changed_at < 'Infinity'::double precision),
  PRIMARY KEY (app_slot, phone_number_id),
  UNIQUE (app_slot, tenant_id, application_id, connection_id),
  FOREIGN KEY(tenant_id,application_id,connection_id) REFERENCES servinexa_provider_connections(tenant_id,application_id,id)
);

CREATE INDEX servinexa_managed_meta_routes_account
  ON servinexa_managed_meta_routes (app_id, waba_id, phone_number_id);

CREATE TABLE servinexa_managed_meta_bindings (
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  binding_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('active', 'paused', 'revoked')),
  configuration jsonb NOT NULL CHECK(jsonb_typeof(configuration)='object' AND octet_length(configuration::text) <= 262144),
  changed_at double precision NOT NULL CHECK(changed_at >= 0 AND changed_at < 'Infinity'::double precision),
  PRIMARY KEY (app_slot, tenant_id, application_id, connection_id),
  UNIQUE (app_slot, tenant_id, application_id, binding_id),
  FOREIGN KEY(tenant_id,application_id,connection_id) REFERENCES servinexa_provider_connections(tenant_id,application_id,id)
);

CREATE TABLE servinexa_managed_meta_work (
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  poll_at double precision NOT NULL CHECK(poll_at >= 0 AND poll_at < 'Infinity'::double precision),
  PRIMARY KEY (app_slot, tenant_id, application_id, connection_id)
);

CREATE INDEX servinexa_managed_meta_work_ready
  ON servinexa_managed_meta_work (app_slot, poll_at, tenant_id, application_id, connection_id);

CREATE INDEX servinexa_meta_workflow_queue_managed_due
  ON servinexa_meta_workflow_queue
  (app_slot, tenant_id, application_id, connection_id, due_at)
  WHERE state = 'pending';

CREATE INDEX servinexa_meta_workflow_outbox_managed_due
  ON servinexa_meta_workflow_outbox
  (app_slot, tenant_id, application_id, connection_id, due_at)
  WHERE state = 'queued';

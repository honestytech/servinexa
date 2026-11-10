CREATE TABLE meta_pilot_schema (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest varchar(64) NOT NULL
);
CREATE TABLE meta_connections (
  id varchar(32) PRIMARY KEY,
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  version_id varchar(32) NOT NULL,
  binding_id varchar(32) NOT NULL UNIQUE REFERENCES connect_bindings(id),
  app_slot varchar(64) NOT NULL,
  waba_id varchar(32) NOT NULL,
  phone_number_id varchar(32) NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  configuration text NOT NULL,
  UNIQUE(app_slot, waba_id, phone_number_id),
  FOREIGN KEY(application_id, version_id) REFERENCES studio_versions(application_id, id)
);
CREATE TABLE meta_webhooks (
  id varchar(64) PRIMARY KEY,
  app_slot varchar(64) NOT NULL,
  received_at double precision NOT NULL,
  payload text NOT NULL
);
CREATE TABLE meta_inbox (
  connection_id varchar(32) NOT NULL REFERENCES meta_connections(id),
  id varchar(64) NOT NULL,
  ordinal bigserial UNIQUE,
  webhook_id varchar(64) NOT NULL REFERENCES meta_webhooks(id),
  recipient_id varchar(32) NOT NULL,
  digest varchar(64) NOT NULL,
  payload text NOT NULL,
  state varchar(16) NOT NULL DEFAULT 'pending'
    CHECK(state IN ('pending','done','blocked')),
  attempts integer NOT NULL DEFAULT 0,
  due_at double precision NOT NULL,
  code varchar(64),
  PRIMARY KEY(connection_id, id)
);
CREATE INDEX meta_inbox_pending ON meta_inbox(due_at, ordinal) WHERE state='pending';
CREATE TABLE meta_outbox (
  id varchar(32) PRIMARY KEY,
  connection_id varchar(32) NOT NULL REFERENCES meta_connections(id),
  session_id varchar(32) NOT NULL REFERENCES connect_channel_sessions(id),
  recipient_id varchar(32) NOT NULL,
  sequence integer NOT NULL,
  payload text NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued','unknown','accepted','sent','delivered','read','failed','blocked')),
  provider_id varchar(512),
  attempts integer NOT NULL DEFAULT 0,
  due_at double precision NOT NULL,
  last_inbound_at double precision NOT NULL,
  code varchar(64),
  UNIQUE(connection_id, recipient_id, sequence)
);
CREATE UNIQUE INDEX meta_outbox_provider ON meta_outbox(connection_id, provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX meta_outbox_pending ON meta_outbox(due_at) WHERE status='queued';
CREATE TRIGGER meta_pilot_schema_immutable BEFORE UPDATE OR DELETE ON meta_pilot_schema
FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

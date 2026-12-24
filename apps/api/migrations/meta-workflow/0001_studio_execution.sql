CREATE TABLE servinexa_meta_workflow_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  key_digest text NOT NULL CHECK (key_digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_workflow_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_workflow_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_meta_workflow_queue (
  ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  event_key text NOT NULL,
  peer_hash text NOT NULL CHECK (peer_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('pending','blocked','quarantined','done')),
  due_at double precision NOT NULL CHECK (due_at >= 0 AND due_at < 'Infinity'::double precision),
  code text,
  PRIMARY KEY (app_slot,tenant_id,application_id,connection_id,event_key),
  FOREIGN KEY (app_slot,tenant_id,application_id,connection_id,event_key)
    REFERENCES servinexa_meta_webhook_inbox(app_slot,tenant_id,application_id,connection_id,event_key)
);
CREATE INDEX servinexa_meta_workflow_queue_pending
  ON servinexa_meta_workflow_queue(connection_id,peer_hash,ordinal) WHERE state='pending';
CREATE INDEX servinexa_meta_workflow_queue_due
  ON servinexa_meta_workflow_queue(connection_id,due_at,ordinal) WHERE state='pending';
CREATE TABLE servinexa_meta_workflow_peers (
  connection_id text NOT NULL CHECK (connection_id ~ '^[a-f0-9]{32}$'),
  peer_hash text NOT NULL CHECK (peer_hash ~ '^[a-f0-9]{64}$'),
  conversation_id text NOT NULL CHECK (conversation_id ~ '^[a-f0-9]{32}$'),
  session_id text NOT NULL CHECK (session_id ~ '^[a-f0-9]{32}$'),
  pending_message text,
  PRIMARY KEY (connection_id, peer_hash)
);
CREATE TABLE servinexa_meta_workflow_events (
  connection_id text NOT NULL,
  message_id text NOT NULL CHECK (message_id ~ '^[a-f0-9]{64}$'),
  peer_hash text NOT NULL,
  scope_digest text NOT NULL CHECK (scope_digest ~ '^[a-f0-9]{64}$'),
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 131072),
  response text CHECK (octet_length(response) <= 131072),
  abandoned boolean NOT NULL DEFAULT false,
  claim text NOT NULL CHECK (claim ~ '^[a-f0-9]{32}$'),
  lease_until double precision NOT NULL CHECK (lease_until >= 0 AND lease_until < 'Infinity'::double precision),
  PRIMARY KEY (connection_id, message_id),
  FOREIGN KEY (connection_id, peer_hash)
    REFERENCES servinexa_meta_workflow_peers(connection_id, peer_hash)
);
CREATE TABLE servinexa_meta_workflow_outbox (
  ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  event_key text NOT NULL,
  peer_hash text NOT NULL CHECK (peer_hash ~ '^[a-f0-9]{64}$'),
  scope_digest text NOT NULL CHECK (scope_digest ~ '^[a-f0-9]{64}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 131072),
  state text NOT NULL CHECK (state IN ('queued','unknown','accepted','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  due_at double precision NOT NULL DEFAULT 0 CHECK (due_at >= 0 AND due_at < 'Infinity'::double precision),
  code text,
  received_at double precision NOT NULL CHECK (received_at >= 0 AND received_at < 'Infinity'::double precision),
  provider_id text CHECK (octet_length(provider_id) <= 512),
  PRIMARY KEY (app_slot,tenant_id,application_id,connection_id,event_key),
  FOREIGN KEY (app_slot,tenant_id,application_id,connection_id,event_key)
    REFERENCES servinexa_meta_webhook_inbox(app_slot,tenant_id,application_id,connection_id,event_key)
);
CREATE INDEX servinexa_meta_workflow_outbox_dispatch
  ON servinexa_meta_workflow_outbox(connection_id,ordinal) WHERE state='queued';
CREATE INDEX servinexa_meta_workflow_outbox_peer
  ON servinexa_meta_workflow_outbox(connection_id,peer_hash,ordinal DESC);
CREATE INDEX servinexa_meta_webhook_workflow_pending
  ON servinexa_meta_webhook_inbox(app_slot,tenant_id,application_id,connection_id,received_at,event_key)
  WHERE kind='message' AND state='pending';

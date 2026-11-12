CREATE TABLE native_whatsapp_schema (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER native_whatsapp_schema_immutable BEFORE UPDATE OR DELETE
  ON native_whatsapp_schema FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE native_whatsapp_peers (
  connection_id text NOT NULL CHECK (connection_id ~ '^[a-f0-9]{32}$'),
  peer_hash text NOT NULL CHECK (peer_hash ~ '^[a-f0-9]{64}$'),
  conversation_id text NOT NULL CHECK (conversation_id ~ '^[a-f0-9]{32}$'),
  session_id text NOT NULL CHECK (session_id ~ '^[a-f0-9]{32}$'),
  pending_message text,
  PRIMARY KEY (connection_id, peer_hash)
);
CREATE TABLE native_whatsapp_events (
  connection_id text NOT NULL,
  message_id text NOT NULL CHECK (message_id ~ '^(SM|MM)[a-f0-9]{32}$'),
  peer_hash text NOT NULL,
  scope_digest text NOT NULL CHECK (scope_digest ~ '^[a-f0-9]{64}$'),
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 131072),
  response text CHECK (octet_length(response) <= 131072),
  claim text NOT NULL CHECK (claim ~ '^[a-f0-9]{32}$'),
  lease_until bigint NOT NULL CHECK (lease_until >= 0),
  PRIMARY KEY (connection_id, message_id),
  FOREIGN KEY (connection_id, peer_hash)
    REFERENCES native_whatsapp_peers(connection_id, peer_hash)
);

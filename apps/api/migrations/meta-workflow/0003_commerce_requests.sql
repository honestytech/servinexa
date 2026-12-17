CREATE TABLE servinexa_meta_commerce_metadata (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_commerce_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_commerce_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_meta_commerce_requests (
  app_slot text NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  event_key text NOT NULL,
  reference text NOT NULL CHECK (reference ~ '^[a-f0-9]{32}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 131072),
  received_at double precision NOT NULL CHECK (received_at >= 0 AND received_at < 'Infinity'::double precision),
  PRIMARY KEY (app_slot,tenant_id,application_id,connection_id,event_key),
  UNIQUE (tenant_id,application_id,connection_id,reference),
  FOREIGN KEY (app_slot,tenant_id,application_id,connection_id,event_key)
    REFERENCES servinexa_meta_webhook_inbox(app_slot,tenant_id,application_id,connection_id,event_key)
);
CREATE INDEX servinexa_meta_commerce_requests_page
  ON servinexa_meta_commerce_requests(tenant_id,application_id,connection_id,received_at DESC,reference DESC);

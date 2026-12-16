CREATE TABLE servinexa_meta_webhook_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest varchar(64) NOT NULL,
  key_digest varchar(64) NOT NULL
);
CREATE TABLE servinexa_meta_webhook_budgets (
  app_slot varchar(64) NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  events integer NOT NULL DEFAULT 0 CHECK(events BETWEEN 0 AND 10000),
  bytes bigint NOT NULL DEFAULT 0 CHECK(bytes BETWEEN 0 AND 67108864),
  PRIMARY KEY(app_slot,tenant_id,application_id,connection_id),
  FOREIGN KEY(tenant_id,application_id,connection_id)
    REFERENCES servinexa_provider_connections(tenant_id,application_id,id)
);
CREATE TABLE servinexa_meta_webhook_accounts (
  app_id varchar(32) NOT NULL,
  waba_id varchar(32) NOT NULL,
  tenant_id text NOT NULL REFERENCES customers(id),
  PRIMARY KEY(app_id,waba_id),
  UNIQUE(app_id,waba_id,tenant_id)
);
CREATE TABLE servinexa_meta_webhook_routes (
  app_id varchar(32) NOT NULL,
  waba_id varchar(32) NOT NULL,
  phone_number_id varchar(32) NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  PRIMARY KEY(app_id,waba_id,phone_number_id),
  UNIQUE(app_id,phone_number_id),
  FOREIGN KEY(app_id,waba_id,tenant_id)
    REFERENCES servinexa_meta_webhook_accounts(app_id,waba_id,tenant_id),
  FOREIGN KEY(tenant_id,application_id,connection_id)
    REFERENCES servinexa_provider_connections(tenant_id,application_id,id)
);
CREATE TABLE servinexa_meta_webhook_inbox (
  app_slot varchar(64) NOT NULL,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  event_key varchar(64) NOT NULL,
  content_digest varchar(64) NOT NULL,
  route_digest varchar(64) NOT NULL,
  kind varchar(16) NOT NULL CHECK(kind IN ('message','status','unsupported')),
  state varchar(16) NOT NULL CHECK(state IN ('pending','quarantined')),
  received_at double precision NOT NULL,
  payload text NOT NULL,
  PRIMARY KEY(app_slot,tenant_id,application_id,connection_id,event_key),
  FOREIGN KEY(app_slot,tenant_id,application_id,connection_id)
    REFERENCES servinexa_meta_webhook_budgets(app_slot,tenant_id,application_id,connection_id)
);
CREATE INDEX servinexa_meta_webhook_pending
  ON servinexa_meta_webhook_inbox(tenant_id,application_id,connection_id,received_at,event_key)
  WHERE state='pending';
CREATE TRIGGER servinexa_meta_webhook_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_webhook_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_meta_webhook_routes_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_webhook_routes
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_meta_webhook_accounts_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_webhook_accounts
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

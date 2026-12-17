CREATE TABLE servinexa_payments_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest varchar(64) NOT NULL,
  key_digest varchar(64) NOT NULL
);
CREATE TABLE servinexa_payments (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  id varchar(32) NOT NULL,
  connection_id varchar(32) NOT NULL,
  request_id varchar(32) NOT NULL,
  request_digest varchar(64) NOT NULL,
  business_hash varchar(64) NOT NULL,
  binding varchar(64) NOT NULL,
  provider_namespace varchar(64) NOT NULL,
  provider_id_hash varchar(64),
  state varchar(16) NOT NULL CHECK (state IN ('unknown','not_sent','pending','paid','failed')),
  payload bytea NOT NULL CHECK (octet_length(payload) <= 32796),
  created_at double precision NOT NULL,
  callback_received boolean NOT NULL DEFAULT false,
  check_count integer NOT NULL DEFAULT 0 CHECK (check_count BETWEEN 0 AND 100),
  check_claim varchar(32),
  check_until double precision,
  PRIMARY KEY (tenant_id, application_id, id),
  UNIQUE (tenant_id, application_id, request_id),
  UNIQUE (tenant_id, application_id, business_hash),
  UNIQUE (provider_namespace, provider_id_hash)
);
CREATE INDEX servinexa_payments_history
  ON servinexa_payments(tenant_id,application_id,connection_id,created_at DESC,id DESC);
CREATE TABLE servinexa_payment_checks (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  request_id varchar(32) NOT NULL,
  payment_id varchar(32) NOT NULL,
  request_digest varchar(64) NOT NULL,
  state varchar(16) NOT NULL CHECK (state IN ('started','complete','failed')),
  PRIMARY KEY (tenant_id,application_id,request_id),
  FOREIGN KEY (tenant_id,application_id,payment_id)
    REFERENCES servinexa_payments(tenant_id,application_id,id)
);
CREATE TABLE servinexa_payment_budgets (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  minute bigint NOT NULL,
  minute_count integer NOT NULL CHECK (minute_count BETWEEN 0 AND 10),
  day bigint NOT NULL,
  day_count integer NOT NULL CHECK (day_count BETWEEN 0 AND 100),
  payment_count integer NOT NULL CHECK (payment_count BETWEEN 0 AND 1000),
  PRIMARY KEY (tenant_id,application_id)
);

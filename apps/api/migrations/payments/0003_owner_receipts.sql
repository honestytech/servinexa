CREATE TABLE servinexa_payment_receipts_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest varchar(64) NOT NULL,
  key_digest varchar(64) NOT NULL
);
CREATE TABLE servinexa_payment_receipts (
  event_id varchar(32) PRIMARY KEY,
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  connection_id varchar(32) NOT NULL,
  payment_id varchar(32) NOT NULL,
  payment_state varchar(16) NOT NULL CHECK (payment_state IN ('paid','failed')),
  authority varchar(64) NOT NULL,
  destination varchar(64) NOT NULL,
  payload bytea NOT NULL CHECK (octet_length(payload)<=32796),
  state varchar(16) NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','uncertain','delivered')),
  next_attempt_at double precision NOT NULL,
  lease varchar(32),
  lease_until double precision,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100000),
  delivered_at double precision,
  UNIQUE (tenant_id,application_id,payment_id,payment_state),
  FOREIGN KEY (tenant_id,application_id,payment_id)
    REFERENCES servinexa_payments(tenant_id,application_id,id)
);
CREATE INDEX servinexa_payment_receipts_due
  ON servinexa_payment_receipts(tenant_id,application_id,connection_id,authority,destination,next_attempt_at,event_id)
  WHERE state<>'delivered';

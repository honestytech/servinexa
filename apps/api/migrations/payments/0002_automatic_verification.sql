CREATE TABLE servinexa_payment_automation_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest varchar(64) NOT NULL
);
ALTER TABLE servinexa_payments
  ADD COLUMN auto_check_at double precision,
  ADD COLUMN callback_generation bigint NOT NULL DEFAULT 0,
  ADD COLUMN auto_observed_generation bigint NOT NULL DEFAULT 0,
  ADD COLUMN auto_poll_count integer NOT NULL DEFAULT 0 CHECK (auto_poll_count BETWEEN 0 AND 24),
  ADD COLUMN auto_failures integer NOT NULL DEFAULT 0 CHECK (auto_failures BETWEEN 0 AND 10);
CREATE TABLE servinexa_payment_auto_budgets (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  minute bigint NOT NULL,
  minute_count integer NOT NULL CHECK (minute_count BETWEEN 0 AND 10),
  day bigint NOT NULL,
  day_count integer NOT NULL CHECK (day_count BETWEEN 0 AND 100),
  payment_count integer NOT NULL DEFAULT 0 CHECK (payment_count=0),
  PRIMARY KEY (tenant_id,application_id)
);
CREATE INDEX servinexa_payments_automatic_due
  ON servinexa_payments(tenant_id,application_id,connection_id,binding,auto_check_at,id)
  WHERE auto_check_at IS NOT NULL AND state IN ('unknown','pending');
CREATE INDEX servinexa_payments_callback_reference
  ON servinexa_payments(provider_namespace,id);
CREATE TABLE servinexa_payment_callback_jobs (
  binding varchar(64) NOT NULL,
  id_hash varchar(64) NOT NULL,
  payload bytea NOT NULL CHECK (octet_length(payload)<=1024),
  received_at double precision NOT NULL,
  next_attempt_at double precision NOT NULL,
  lease varchar(32),
  lease_until double precision,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  completed_at double precision,
  failed boolean NOT NULL DEFAULT false,
  generation bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (binding,id_hash)
);
CREATE INDEX servinexa_payment_callback_due
  ON servinexa_payment_callback_jobs(binding,next_attempt_at,id_hash)
  WHERE completed_at IS NULL;
CREATE TABLE servinexa_payment_callback_budgets (
  binding varchar(64) PRIMARY KEY,
  minute bigint NOT NULL,
  minute_count integer NOT NULL CHECK (minute_count BETWEEN 0 AND 10),
  day bigint NOT NULL,
  day_count integer NOT NULL CHECK (day_count BETWEEN 0 AND 100)
);
UPDATE servinexa_payments SET auto_check_at=created_at
  WHERE state='pending' AND provider_id_hash IS NOT NULL;

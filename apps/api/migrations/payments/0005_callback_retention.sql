ALTER TABLE servinexa_payment_callback_jobs
  DROP CONSTRAINT servinexa_payment_callback_jobs_payload_check;
ALTER TABLE servinexa_payment_callback_jobs
  ADD CONSTRAINT servinexa_payment_callback_jobs_payload_check
  CHECK (octet_length(payload) <= 32796);
CREATE TABLE servinexa_payment_callback_retention_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest varchar(64) NOT NULL
);

CREATE TABLE servinexa_phone_verification (
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  revision integer NOT NULL CHECK (revision > 0),
  enabled boolean NOT NULL,
  account_sid varchar(34) NOT NULL,
  service_sid varchar(34) NOT NULL,
  sealed_token text NOT NULL,
  PRIMARY KEY (tenant_id, application_id)
);
CREATE TABLE servinexa_phone_verification_usage (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  operation varchar(8) NOT NULL,
  subject varchar(64) NOT NULL,
  window_started_at bigint NOT NULL,
  used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (tenant_id, application_id, operation, subject, window_started_at),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES servinexa_phone_verification(tenant_id, application_id)
);
CREATE TABLE servinexa_phone_verification_tests (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  id varchar(32) NOT NULL,
  actor_id varchar(128) NOT NULL,
  state jsonb NOT NULL,
  expires_at double precision NOT NULL,
  PRIMARY KEY (tenant_id, application_id, id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES servinexa_phone_verification(tenant_id, application_id)
);
CREATE INDEX servinexa_phone_verification_tests_expiry
  ON servinexa_phone_verification_tests(expires_at);
CREATE INDEX servinexa_phone_verification_usage_expiry
  ON servinexa_phone_verification_usage(window_started_at);

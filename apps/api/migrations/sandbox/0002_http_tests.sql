CREATE TABLE sandbox_http_credentials (
  tenant_id text NOT NULL REFERENCES customers(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  integration_id varchar(32) NOT NULL REFERENCES connect_integrations(id),
  reference text NOT NULL,
  sealed text NOT NULL,
  PRIMARY KEY (tenant_id, application_id, integration_id, reference)
);
CREATE TABLE sandbox_http_usage (
  tenant_id text PRIMARY KEY REFERENCES customers(id),
  day bigint NOT NULL,
  daily integer NOT NULL CHECK(daily >= 0),
  minute bigint NOT NULL,
  minutely integer NOT NULL CHECK(minutely >= 0),
  stored_tests integer NOT NULL CHECK(stored_tests >= 0),
  storage_bytes bigint NOT NULL CHECK(storage_bytes >= 0)
);
CREATE TABLE sandbox_http_tests (
  tenant_id text NOT NULL REFERENCES customers(id),
  test_id varchar(32) NOT NULL,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  integration_id varchar(32) NOT NULL REFERENCES connect_integrations(id),
  fingerprint char(64) NOT NULL,
  status text NOT NULL CHECK(status IN ('started','succeeded','failed','pending','unknown')),
  PRIMARY KEY (tenant_id, test_id)
);

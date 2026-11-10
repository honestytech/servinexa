CREATE TABLE studio_sandbox_usage (
  tenant_id text PRIMARY KEY REFERENCES customers(id),
  applications integer NOT NULL CHECK(applications >= 0),
  storage_bytes bigint NOT NULL CHECK(storage_bytes >= 0),
  day_started_at bigint NOT NULL,
  preview_starts integer NOT NULL CHECK(preview_starts >= 0),
  minute_started_at bigint NOT NULL,
  preview_requests integer NOT NULL CHECK(preview_requests >= 0)
);

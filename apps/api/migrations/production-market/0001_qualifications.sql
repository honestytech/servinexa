CREATE TABLE servinexa_production_market_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  key_digest text NOT NULL CHECK(key_digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER production_market_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_production_market_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_production_market_qualifications (
  tenant_id text PRIMARY KEY REFERENCES customers(id),
  revision integer NOT NULL CHECK(revision > 0),
  document jsonb NOT NULL CHECK(jsonb_typeof(document)='object')
);
CREATE TABLE servinexa_production_market_events (
  tenant_id text NOT NULL REFERENCES customers(id),
  revision integer NOT NULL CHECK(revision > 0),
  document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
  PRIMARY KEY(tenant_id,revision)
);
CREATE TRIGGER production_market_events_immutable BEFORE UPDATE OR DELETE
  ON servinexa_production_market_events FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE INDEX production_market_bound_admin_idx ON customer_members(customer_id,id) WHERE role='admin';

CREATE TABLE servinexa_production_suspension_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_production_suspension_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_suspension_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_production_workspace_suspensions (
  tenant_id text PRIMARY KEY REFERENCES customers(id),
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('active', 'suspended')),
  document jsonb NOT NULL,
  CHECK (document->>'tenant_id' = tenant_id)
);
CREATE TABLE servinexa_production_workspace_suspension_events (
  tenant_id text NOT NULL REFERENCES customers(id),
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL,
  PRIMARY KEY (tenant_id, revision)
);
CREATE TRIGGER servinexa_production_workspace_suspension_events_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_workspace_suspension_events
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

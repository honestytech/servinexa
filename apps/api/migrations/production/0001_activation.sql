CREATE TABLE servinexa_production_activations (
  customer_id text PRIMARY KEY REFERENCES customers(id),
  document text NOT NULL
);
CREATE TABLE servinexa_production_events (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers(id),
  actor text NOT NULL,
  reason text NOT NULL,
  document text NOT NULL,
  created_at double precision NOT NULL
);
CREATE TRIGGER servinexa_production_events_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_events
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

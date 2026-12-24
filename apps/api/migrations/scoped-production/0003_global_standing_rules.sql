CREATE TABLE servinexa_production_global_rule_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_production_global_rule_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_global_rule_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_production_global_standing_rules (
  market_profile_id text NOT NULL,
  market_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL,
  PRIMARY KEY (market_profile_id, market_key),
  CHECK (document->>'market_profile_id' = market_profile_id)
);
CREATE TABLE servinexa_production_global_standing_rule_events (
  market_profile_id text NOT NULL,
  market_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL,
  PRIMARY KEY (market_profile_id, market_key, revision)
);
CREATE TRIGGER servinexa_production_global_standing_rule_events_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_global_standing_rule_events
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

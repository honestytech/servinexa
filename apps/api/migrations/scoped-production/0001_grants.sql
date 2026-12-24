CREATE TABLE servinexa_scoped_production_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_scoped_production_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_scoped_production_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_production_scoped_grants (
  tenant_id text NOT NULL REFERENCES customers(id),
  application_id text NOT NULL,
  binding_id text NOT NULL,
  publication_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('active', 'denied', 'revoked')),
  expires_at double precision NOT NULL,
  document jsonb NOT NULL,
  PRIMARY KEY (tenant_id, application_id, binding_id, publication_id),
  CHECK (document->>'tenant_id' = tenant_id),
  CHECK (document->>'application_id' = application_id),
  CHECK (document->>'binding_id' = binding_id),
  CHECK (document->>'publication_id' = publication_id)
);
CREATE TABLE servinexa_production_standing_rules (
  tenant_id text NOT NULL REFERENCES customers(id),
  market_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL,
  PRIMARY KEY (tenant_id, market_key)
);
CREATE TABLE servinexa_production_standing_rule_events (
  tenant_id text NOT NULL REFERENCES customers(id),
  market_key text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL,
  PRIMARY KEY (tenant_id, market_key, revision)
);
CREATE TRIGGER servinexa_production_standing_rule_events_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_standing_rule_events
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TABLE servinexa_production_activation_requests (
  tenant_id text NOT NULL REFERENCES customers(id),
  request_id text NOT NULL,
  request_digest text NOT NULL,
  actor_id text NOT NULL,
  application_id text NOT NULL,
  binding_id text NOT NULL,
  publication_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('request', 'approve', 'revoke')),
  requested_at double precision NOT NULL,
  PRIMARY KEY (tenant_id, request_id)
);
CREATE TRIGGER servinexa_production_activation_requests_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_activation_requests
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_production_activation_decisions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  request_id text NOT NULL,
  document jsonb NOT NULL,
  UNIQUE (tenant_id, request_id),
  FOREIGN KEY (tenant_id, request_id)
    REFERENCES servinexa_production_activation_requests(tenant_id, request_id)
);
CREATE TRIGGER servinexa_production_activation_decisions_immutable
  BEFORE UPDATE OR DELETE ON servinexa_production_activation_decisions
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

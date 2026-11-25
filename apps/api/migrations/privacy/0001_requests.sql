-- Explicit offline provisioning only. No subject content belongs in these records.
CREATE TABLE servinexa_privacy_requests (
  id uuid PRIMARY KEY,
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  document text NOT NULL
);
CREATE INDEX servinexa_privacy_requests_scope
  ON servinexa_privacy_requests(tenant_id,application_id,id);
CREATE INDEX servinexa_privacy_held_scopes
  ON servinexa_privacy_requests(tenant_id,application_id)
  WHERE document::jsonb->>'hold'='true';
CREATE TABLE servinexa_privacy_events (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES servinexa_privacy_requests(id),
  revision integer NOT NULL CHECK(revision>0),
  previous_digest char(64) NOT NULL,
  digest char(64) NOT NULL UNIQUE,
  document text NOT NULL,
  UNIQUE(request_id,revision)
);
CREATE TRIGGER servinexa_privacy_events_immutable BEFORE UPDATE OR DELETE
  ON servinexa_privacy_events FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_privacy_events_no_truncate BEFORE TRUNCATE
  ON servinexa_privacy_events FOR EACH STATEMENT EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_privacy_requests_no_delete BEFORE DELETE
  ON servinexa_privacy_requests FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_privacy_requests_no_truncate BEFORE TRUNCATE
  ON servinexa_privacy_requests FOR EACH STATEMENT EXECUTE FUNCTION studio_immutable_record();
CREATE INDEX servinexa_privacy_simulations_scope ON studio_simulations(application_id,id);

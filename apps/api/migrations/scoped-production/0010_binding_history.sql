CREATE INDEX connect_binding_publication_history ON connect_bindings
  (application_id, (COALESCE(document::jsonb->>'version_id',version_id)), id DESC);

CREATE TABLE servinexa_binding_history_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_binding_history_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_binding_history_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

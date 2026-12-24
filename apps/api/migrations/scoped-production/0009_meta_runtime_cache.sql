CREATE INDEX connect_channel_live_binding_expiry ON connect_channel_sessions
  (binding_id,((document::jsonb->>'expires_at')::double precision));

CREATE TABLE servinexa_meta_runtime_cache_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_meta_runtime_cache_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_runtime_cache_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

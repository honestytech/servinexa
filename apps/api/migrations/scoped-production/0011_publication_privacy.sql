-- The database encoding is fixed; publication hashes always use UTF-8.
CREATE FUNCTION studio_publication_privacy_digest(source text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(source,'UTF8')),'hex')
$$;
CREATE INDEX studio_version_publication_privacy ON studio_versions
  (application_id, (studio_publication_privacy_digest(document::jsonb->>'definition')));

CREATE TABLE servinexa_publication_privacy_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_publication_privacy_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_publication_privacy_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

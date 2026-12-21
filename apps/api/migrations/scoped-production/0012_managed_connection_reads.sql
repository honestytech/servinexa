CREATE INDEX studio_draft_capability_contracts ON studio_drafts
  USING gin (((document::jsonb->>'capabilities')::jsonb) jsonb_path_ops);
CREATE INDEX studio_version_capability_contracts ON studio_versions
  USING gin (((document::jsonb->>'capabilities')::jsonb) jsonb_path_ops);
CREATE INDEX connect_managed_contract_revisions ON connect_integrations
  (application_id, (((document::jsonb->>'capability')::jsonb)->>'id'),
   (((document::jsonb->>'capability')::jsonb)->>'contract_version'),
   ((document::jsonb->>'revision')::integer) DESC, id DESC)
  WHERE document::jsonb->>'mode'='managed';
CREATE INDEX connect_integration_picker_mode ON connect_integrations
  (application_id, (document::jsonb->>'mode'), ((document::jsonb->>'revision')::integer) DESC, id DESC);

CREATE TABLE servinexa_managed_connection_reads_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_managed_connection_reads_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_managed_connection_reads_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

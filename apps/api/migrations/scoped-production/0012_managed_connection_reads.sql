-- Rebuildable identity metadata only; authored JSON remains lossless text.
CREATE TABLE studio_capability_contracts (
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  source_kind text NOT NULL CHECK(source_kind IN ('draft','version','managed')),
  source_id varchar(32) NOT NULL,
  capability_id varchar(128) NOT NULL,
  contract_version varchar(64) NOT NULL,
  capability_digest varchar(64) NOT NULL,
  capability text NOT NULL,
  revision integer NOT NULL,
  PRIMARY KEY(source_kind,source_id,capability_id,contract_version)
);
CREATE INDEX studio_saved_capability_digest ON studio_capability_contracts
  (application_id,capability_id,contract_version,capability_digest,source_kind);
CREATE INDEX connect_managed_contract_revisions ON studio_capability_contracts
  (application_id,capability_id,contract_version,revision DESC,source_id DESC)
  WHERE source_kind='managed';
CREATE INDEX connect_integration_picker_mode ON connect_integrations
  (application_id, (document::json->>'mode'), ((document::json->>'revision')::integer) DESC, id DESC);

CREATE TABLE servinexa_managed_connection_reads_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_managed_connection_reads_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_managed_connection_reads_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

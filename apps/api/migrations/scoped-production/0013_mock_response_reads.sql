CREATE TABLE connect_mock_contracts (
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  integration_id varchar(32) PRIMARY KEY REFERENCES connect_integrations(id) ON DELETE CASCADE,
  capability_digest varchar(64) NOT NULL,
  revision integer NOT NULL CHECK(revision > 0)
);
CREATE INDEX connect_mock_contract_latest ON connect_mock_contracts
  (application_id,capability_digest,revision DESC,integration_id DESC);
CREATE TABLE servinexa_mock_response_reads_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_mock_response_reads_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_mock_response_reads_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

ALTER TABLE servinexa_meta_workflow_queue ADD COLUMN input_configuration_digest text
  CHECK (input_configuration_digest ~ '^[a-f0-9]{64}$');

CREATE TABLE servinexa_meta_workflow_input_authority_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_workflow_input_authority_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_workflow_input_authority_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

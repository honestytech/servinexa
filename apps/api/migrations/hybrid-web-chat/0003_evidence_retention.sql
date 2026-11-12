ALTER TABLE servinexa_hybrid_web_chat_sessions
  ADD COLUMN updated_at bigint NOT NULL DEFAULT 0,
  ADD COLUMN legal_hold boolean NOT NULL DEFAULT true,
  ADD COLUMN evidence_digest text;
-- Existing rows remain held until explicitly reviewed; new writes release only
-- their own default hold. Tombstones retain the primary key and billing receipt.
CREATE INDEX servinexa_hybrid_web_chat_retention
  ON servinexa_hybrid_web_chat_sessions(tenant_id,application_id,expires_at,id)
  WHERE lifecycle='terminal' AND NOT legal_hold AND evidence_digest IS NULL;
CREATE TABLE servinexa_hybrid_effect_resolutions (
  session_id text NOT NULL REFERENCES servinexa_hybrid_web_chat_sessions(id),
  approval_ref text NOT NULL,
  approval_digest text NOT NULL,
  result_digest text NOT NULL,
  evidence_digest text NOT NULL,
  acknowledgement_digest text NOT NULL,
  operator_id text NOT NULL,
  reconciler_id text NOT NULL,
  expected_revision bigint NOT NULL,
  accepted_at bigint NOT NULL,
  PRIMARY KEY(session_id,approval_ref)
);
CREATE TRIGGER servinexa_hybrid_effect_resolutions_immutable
  BEFORE UPDATE OR DELETE ON servinexa_hybrid_effect_resolutions
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

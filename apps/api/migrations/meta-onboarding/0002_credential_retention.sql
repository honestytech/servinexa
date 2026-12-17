CREATE TABLE servinexa_meta_onboarding_retention_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest varchar(64) NOT NULL
);
ALTER TABLE servinexa_meta_onboarding
  DROP CONSTRAINT servinexa_meta_onboarding_check1;
UPDATE servinexa_meta_onboarding SET encrypted_credential=NULL
  WHERE encrypted_credential IS NOT NULL AND (
    phase='connected' OR EXISTS (
      SELECT 1 FROM studio_applications app
      WHERE app.tenant_id=servinexa_meta_onboarding.tenant_id
        AND app.id=servinexa_meta_onboarding.application_id
        AND app.document::jsonb->'offboarding' IS NOT NULL
        AND app.document::jsonb->'offboarding' <> 'null'::jsonb
    )
  );
ALTER TABLE servinexa_meta_onboarding
  ADD CONSTRAINT servinexa_meta_onboarding_credential_assets
    CHECK(encrypted_credential IS NULL OR assets IS NOT NULL),
  ADD CONSTRAINT servinexa_meta_onboarding_connected_without_credential
    CHECK(phase <> 'connected' OR encrypted_credential IS NULL);
CREATE TRIGGER servinexa_meta_onboarding_retention_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_onboarding_retention_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

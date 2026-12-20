CREATE UNIQUE INDEX connect_binding_local_code ON connect_bindings(tenant_id,service_key)
  WHERE service_key IS NOT NULL AND document::jsonb->>'execution_mode' IS DISTINCT FROM 'production';

CREATE TABLE servinexa_local_ussd_identity_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_local_ussd_identity_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_local_ussd_identity_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

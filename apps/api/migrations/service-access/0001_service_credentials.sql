-- Additive, explicitly provisioned service-only metadata access; no human roles.
CREATE TABLE servinexa_service_credentials (
  id varchar(32) PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  owner_member_id varchar(32) NOT NULL REFERENCES customer_members(id) ON DELETE CASCADE,
  owner_identity_hash varchar(64) NOT NULL CHECK(owner_identity_hash ~ '^[a-f0-9]{64}$'),
  environment text NOT NULL CHECK(environment IN ('sandbox','production')),
  audience text NOT NULL CHECK(audience='application.metadata.read'),
  token_hash varchar(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  created_at double precision NOT NULL CHECK(created_at >= 0 AND created_at < 'Infinity'::double precision),
  expires_at double precision NOT NULL CHECK(expires_at >= created_at+300 AND expires_at <= created_at+86400),
  revoked_at double precision CHECK(revoked_at >= created_at AND revoked_at < 'Infinity'::double precision)
);
CREATE INDEX servinexa_service_credentials_tenant ON servinexa_service_credentials(tenant_id,application_id,owner_member_id,environment);
CREATE TABLE servinexa_service_audit (
  tenant_id varchar(64) NOT NULL,
  credential_id varchar(32) NOT NULL,
  application_id varchar(32) NOT NULL,
  owner_member_id varchar(32) NOT NULL,
  environment text NOT NULL CHECK(environment IN ('sandbox','production')),
  action text NOT NULL CHECK(action IN ('issued','revoked')),
  created_at double precision NOT NULL CHECK(created_at >= 0 AND created_at < 'Infinity'::double precision),
  PRIMARY KEY(tenant_id,credential_id,action)
);
CREATE TRIGGER servinexa_service_audit_immutable BEFORE UPDATE OR DELETE ON servinexa_service_audit
FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

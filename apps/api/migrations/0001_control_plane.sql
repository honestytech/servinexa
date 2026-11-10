-- Explicit local extension after Alembic 0005; never applied at API startup.
CREATE TABLE studio_applications (
  id varchar(32) PRIMARY KEY,
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  document text NOT NULL
);
CREATE INDEX studio_application_tenant ON studio_applications(tenant_id);
CREATE TABLE studio_drafts (
  id varchar(32) PRIMARY KEY,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  document text NOT NULL
);
CREATE TABLE studio_versions (
  id varchar(32) PRIMARY KEY,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  document text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  draft_id varchar(32) NOT NULL REFERENCES studio_drafts(id),
  UNIQUE(application_id, version),
  UNIQUE(draft_id)
);
CREATE TABLE connect_integrations (
  id varchar(32) PRIMARY KEY,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  document text NOT NULL
);
CREATE TABLE connect_bindings (
  id varchar(32) PRIMARY KEY,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  document text NOT NULL
);
CREATE TABLE studio_simulations (
  id varchar(32) PRIMARY KEY,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  document text NOT NULL
);
CREATE TABLE studio_audit (
  id varchar(32) PRIMARY KEY,
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  document text NOT NULL
);
CREATE INDEX studio_draft_application ON studio_drafts(application_id);
CREATE INDEX studio_version_application ON studio_versions(application_id);
CREATE INDEX connect_integration_application ON connect_integrations(application_id);
CREATE INDEX connect_binding_application ON connect_bindings(application_id);
CREATE INDEX studio_simulation_application ON studio_simulations(application_id);
CREATE INDEX studio_audit_application ON studio_audit(application_id);
CREATE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable control-plane record';
END;
$$;
CREATE TRIGGER studio_immutable_versions BEFORE UPDATE OR DELETE ON studio_versions
FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER studio_immutable_audit BEFORE UPDATE OR DELETE ON studio_audit
FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

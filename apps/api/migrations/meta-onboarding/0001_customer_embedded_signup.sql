CREATE TABLE servinexa_meta_onboarding_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest varchar(64) NOT NULL,
  key_digest varchar(64) NOT NULL
);
CREATE UNIQUE INDEX servinexa_meta_onboarding_application_scope
  ON studio_applications(tenant_id,id);
CREATE TABLE servinexa_meta_onboarding (
  id varchar(32) PRIMARY KEY,
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  actor_id text NOT NULL,
  configuration_digest varchar(64) NOT NULL,
  state_digest varchar(64) NOT NULL UNIQUE,
  code_digest varchar(64),
  idempotency_key varchar(32) NOT NULL,
  phase varchar(32) NOT NULL CHECK(phase IN (
    'pending','exchange_claimed','subscription_claimed','ready_to_commit',
    'connected','cancelled','recovery_required'
  )),
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL CHECK(expires_at > created_at),
  assets jsonb,
  encrypted_credential text,
  UNIQUE(tenant_id,application_id,actor_id,idempotency_key),
  UNIQUE(configuration_digest,code_digest),
  FOREIGN KEY(tenant_id,application_id) REFERENCES studio_applications(tenant_id,id),
  CHECK((assets IS NULL) = (encrypted_credential IS NULL))
);
CREATE INDEX servinexa_meta_onboarding_start_budget
  ON servinexa_meta_onboarding(tenant_id,application_id,created_at DESC);
CREATE INDEX servinexa_meta_onboarding_recovery
  ON servinexa_meta_onboarding(tenant_id,application_id,phase,created_at,id)
  WHERE phase IN ('exchange_claimed','subscription_claimed','ready_to_commit','recovery_required');
CREATE TRIGGER servinexa_meta_onboarding_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_onboarding_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

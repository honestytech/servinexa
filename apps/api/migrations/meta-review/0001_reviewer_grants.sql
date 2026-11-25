CREATE TABLE servinexa_meta_review_account (
  id uuid PRIMARY KEY,
  workspace_scope uuid NOT NULL UNIQUE,
  label text NOT NULL CHECK (label = 'Synthetic Meta review sandbox'),
  descriptor jsonb NOT NULL CHECK (descriptor = '{"synthetic":true,"read_only":true,"record":"review-sample-001"}'::jsonb),
  username text NOT NULL UNIQUE CHECK (username ~ '^review_[a-f0-9]{32}$'),
  salt text NOT NULL CHECK (salt ~ '^[a-f0-9]{64}$'),
  password_hash text NOT NULL CHECK (password_hash ~ '^[a-f0-9]{128}$'),
  valid_until double precision NOT NULL CHECK (valid_until > 0 AND valid_until < 'Infinity'::double precision),
  disabled boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX servinexa_meta_review_one_active_account ON servinexa_meta_review_account((true)) WHERE NOT disabled;
CREATE TABLE servinexa_meta_review_session (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  account_id uuid NOT NULL REFERENCES servinexa_meta_review_account(id),
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX servinexa_meta_review_session_account ON servinexa_meta_review_session(account_id,created_at,token_hash);
CREATE INDEX servinexa_meta_review_session_expiry ON servinexa_meta_review_session(expires_at,token_hash);
CREATE TABLE servinexa_meta_review_throttle (
  key text PRIMARY KEY CHECK (key IN ('!schema','!global') OR key ~ '^[a-f0-9]{64}$'),
  failures integer NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 16),
  next_allowed double precision NOT NULL DEFAULT 0,
  touched_at double precision NOT NULL DEFAULT 0,
  schema_version integer,
  digest text,
  CHECK ((key = '!schema' AND schema_version IS NOT NULL AND digest IS NOT NULL AND schema_version = 1 AND digest ~ '^[a-f0-9]{64}$') OR
         (key <> '!schema' AND schema_version IS NULL AND digest IS NULL))
);
CREATE INDEX servinexa_meta_review_throttle_cleanup ON servinexa_meta_review_throttle(touched_at,key) WHERE key NOT IN ('!schema','!global');
CREATE TRIGGER servinexa_meta_review_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_review_throttle
  FOR EACH ROW WHEN (OLD.key = '!schema') EXECUTE FUNCTION studio_immutable_record();

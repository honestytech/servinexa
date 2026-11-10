CREATE TABLE servinexa_auth_transactions (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  challenge text NOT NULL CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  nonce_hash text NOT NULL CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
  portal text NOT NULL CHECK (portal IN ('customer','operator')),
  expires_at double precision NOT NULL
);
CREATE INDEX servinexa_auth_transactions_expiry ON servinexa_auth_transactions(expires_at);

CREATE TABLE servinexa_auth_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  member_id text REFERENCES customer_members(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  operator_domain text,
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL CHECK (expires_at > created_at),
  revoked_at double precision,
  CHECK ((member_id IS NOT NULL AND operator_domain IS NULL) OR
         (member_id IS NULL AND operator_domain IS NOT NULL))
);
CREATE INDEX servinexa_auth_sessions_expiry ON servinexa_auth_sessions(expires_at);

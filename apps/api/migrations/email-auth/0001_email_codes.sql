CREATE TABLE servinexa_email_bindings (
  member_id text PRIMARY KEY REFERENCES customer_members(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254),
  member_identity text NOT NULL CHECK (length(member_identity) BETWEEN 1 AND 512),
  created_at double precision NOT NULL
);
CREATE TABLE servinexa_email_challenges (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  email_key text NOT NULL CHECK (email_key ~ '^[a-f0-9]{64}$'),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  code_hash text NOT NULL CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('login','signup','link')),
  member_id text REFERENCES customer_members(id) ON DELETE CASCADE,
  eligible boolean NOT NULL,
  ready boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at double precision NOT NULL
);
CREATE UNIQUE INDEX servinexa_email_challenge_email ON servinexa_email_challenges(email_key);
CREATE INDEX servinexa_email_challenge_expiry ON servinexa_email_challenges(expires_at);
CREATE TABLE servinexa_email_rates (
  key text PRIMARY KEY CHECK (key ~ '^[a-f0-9]{64}$'),
  starts integer NOT NULL DEFAULT 0 CHECK (starts BETWEEN 0 AND 20),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  last_start double precision NOT NULL DEFAULT 0,
  expires_at double precision NOT NULL
);
CREATE INDEX servinexa_email_rate_expiry ON servinexa_email_rates(expires_at);
CREATE TABLE servinexa_email_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  member_id text NOT NULL REFERENCES servinexa_email_bindings(member_id) ON DELETE CASCADE,
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL CHECK (expires_at > created_at),
  revoked_at double precision
);
CREATE INDEX servinexa_email_session_expiry ON servinexa_email_sessions(expires_at);
CREATE INDEX servinexa_email_session_member ON servinexa_email_sessions(member_id);

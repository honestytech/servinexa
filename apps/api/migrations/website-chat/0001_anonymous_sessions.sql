CREATE TABLE servinexa_website_sessions (
  id varchar(32) PRIMARY KEY,
  binding_id varchar(32) NOT NULL REFERENCES connect_bindings(id),
  origin varchar(300) NOT NULL,
  fingerprint varchar(64) NOT NULL,
  locale varchar(2) NOT NULL CHECK(locale IN ('en','fr')),
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL,
  payload bytea NOT NULL CHECK(octet_length(payload) <= 131100),
  CHECK(expires_at > created_at AND expires_at <= created_at + 1800)
);
CREATE INDEX servinexa_website_session_expiry ON servinexa_website_sessions(expires_at);
CREATE INDEX servinexa_website_session_binding ON servinexa_website_sessions(binding_id,created_at);

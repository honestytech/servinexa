CREATE TABLE servinexa_hybrid_web_chat_sessions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES customers(id),
  application_id text NOT NULL,
  runtime_id text NOT NULL,
  document text NOT NULL
);
CREATE INDEX servinexa_hybrid_web_chat_scope ON servinexa_hybrid_web_chat_sessions(tenant_id,application_id,runtime_id);

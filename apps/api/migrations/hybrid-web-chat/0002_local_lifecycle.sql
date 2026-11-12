ALTER TABLE servinexa_hybrid_web_chat_sessions
  ADD COLUMN lifecycle text NOT NULL DEFAULT 'unresolved'
    CHECK(lifecycle IN ('live','terminal','expired','unresolved')),
  ADD COLUMN expires_at bigint NOT NULL DEFAULT 0;
CREATE INDEX servinexa_hybrid_web_chat_live
  ON servinexa_hybrid_web_chat_sessions(tenant_id,application_id,runtime_id,lifecycle,expires_at);

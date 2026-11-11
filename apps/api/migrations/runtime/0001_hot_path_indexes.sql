CREATE INDEX servinexa_runtime_invocation_conversation
  ON runtime_invocations(conversation_id,status,lease_until);
CREATE INDEX servinexa_channel_receipt_session
  ON connect_channel_receipts(session_id);

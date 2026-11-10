-- Local, explicit channel metadata extension; canonical Runtime journal unchanged.
CREATE UNIQUE INDEX connect_binding_account ON connect_bindings((document::jsonb->>'account_id'))
  WHERE document::jsonb->>'account_id' IS NOT NULL;
CREATE TABLE connect_channel_sessions (
  id varchar(32) PRIMARY KEY,
  binding_id varchar(32) NOT NULL REFERENCES connect_bindings(id),
  application_id varchar(32) NOT NULL REFERENCES studio_applications(id),
  tenant_id varchar(64) NOT NULL REFERENCES customers(id),
  document text NOT NULL
);
CREATE TABLE connect_channel_receipts (
  scope varchar(160) NOT NULL,
  message_id varchar(128) NOT NULL,
  session_id varchar(32) NOT NULL,
  digest varchar(64) NOT NULL,
  response text,
  PRIMARY KEY(scope, message_id)
);
CREATE TABLE connect_channel_outbound (
  id varchar(32) PRIMARY KEY,
  session_id varchar(32) NOT NULL REFERENCES connect_channel_sessions(id),
  account_id varchar(128) NOT NULL,
  document text NOT NULL
);
CREATE INDEX connect_channel_outbound_account ON connect_channel_outbound(account_id, session_id);
CREATE FUNCTION connect_channel_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.scope IS DISTINCT FROM OLD.scope OR NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.digest IS DISTINCT FROM OLD.digest
     OR (OLD.response IS NOT NULL AND NEW.response IS DISTINCT FROM OLD.response) THEN
    RAISE EXCEPTION 'channel receipt is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER connect_channel_receipt_immutable BEFORE UPDATE ON connect_channel_receipts
  FOR EACH ROW EXECUTE FUNCTION connect_channel_receipt_guard();
